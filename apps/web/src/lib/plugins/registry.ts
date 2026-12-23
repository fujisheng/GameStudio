import { Suspense, useSyncExternalStore } from "react";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  type Project,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import type {
  GamePreviewPlugin,
  PluginLinkSurface,
  StudioLinkHandlerContribution,
  StudioRightDockUtilityContribution,
  StudioStatusBarAlignment,
  StudioStatusBarItemContribution,
  StudioToolPlugin,
} from "./types";
import { createCustomGamePreviewPlugin } from "./builtin/CustomGamePreviewPlugin";
import { isCapacitorRuntime } from "../runtime";
import type {
  OpenRightDockPaneInput,
  RightDockPaneRegistry,
  RightDockTab,
} from "../right-dock";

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
  private readonly coreLinkHandlers = new Map<string, StudioLinkHandlerContribution>();
  private readonly coreStatusBarItems = new Map<string, StudioStatusBarItemContribution>();
  private readonly statusBarRegistrationOrder = new Map<string, number>();
  private readonly registrationOrder = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private statusBarSeq = 0;
  private cachedList: StudioToolPlugin[] = [];
  private cachedCoreLinkHandlers: Array<{ id: string; handler: StudioLinkHandlerContribution }> = [];
  private cachedCoreStatusBarItems: Array<{ id: string; item: StudioStatusBarItemContribution; orderSeq: number }> = [];

  private rebuildList(): void {
    this.cachedList = Array.from(this.plugins.values()).sort((a, b) => {
      const pa = a.priority ?? 100;
      const pb = b.priority ?? 100;
      if (pb !== pa) return pb - pa;
      const oa = this.registrationOrder.get(a.id) ?? 0;
      const ob = this.registrationOrder.get(b.id) ?? 0;
      return oa - ob;
    });
    this.cachedCoreLinkHandlers = Array.from(this.coreLinkHandlers.entries()).map(
      ([id, handler]) => ({ id, handler }),
    );
    this.cachedCoreStatusBarItems = Array.from(this.coreStatusBarItems.entries()).map(
      ([id, item]) => ({
        id,
        item,
        orderSeq: this.statusBarRegistrationOrder.get(id) ?? 0,
      }),
    );
  }

  registerCoreStatusBarItem(id: string, item: StudioStatusBarItemContribution): this {
    if (!this.statusBarRegistrationOrder.has(id)) {
      this.statusBarRegistrationOrder.set(id, ++this.statusBarSeq);
    }
    this.coreStatusBarItems.set(id, item);
    this.notify();
    return this;
  }

  unregisterCoreStatusBarItem(id: string): boolean {
    const removed = this.coreStatusBarItems.delete(id);
    this.statusBarRegistrationOrder.delete(id);
    if (removed) {
      this.notify();
    }
    return removed;
  }

  listCoreStatusBarItems = (): Array<{
    id: string;
    item: StudioStatusBarItemContribution;
    orderSeq: number;
  }> => {
    return this.cachedCoreStatusBarItems;
  };

  registerCoreLinkHandler(id: string, handler: StudioLinkHandlerContribution): this {
    this.coreLinkHandlers.set(id, handler);
    this.notify();
    return this;
  }

  unregisterCoreLinkHandler(id: string): boolean {
    const removed = this.coreLinkHandlers.delete(id);
    if (removed) {
      this.notify();
    }
    return removed;
  }

  listCoreLinkHandlers = (): Array<{ id: string; handler: StudioLinkHandlerContribution }> => {
    return this.cachedCoreLinkHandlers;
  };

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

export interface ResolvedRightDockUtility {
  plugin: StudioToolPlugin;
  record: StudioPluginRecord;
  utility: StudioRightDockUtilityContribution;
  priority: number;
}

function normalizeUtilityIcon(
  rawIcon: string | undefined,
  fallback: StudioRightDockUtilityContribution["icon"],
): StudioRightDockUtilityContribution["icon"] {
  if (
    rawIcon === "globe" ||
    rawIcon === "blocks" ||
    rawIcon === "gamepad" ||
    rawIcon === "code" ||
    rawIcon === "wrench"
  ) {
    return rawIcon;
  }
  return fallback;
}

/** 解析已安装且已启用插件声明的右侧常驻工具栏按钮，按 priority 降序排列 */
export function resolveActiveRightDockUtilities(
  registry: StudioToolPluginRegistry,
  records?: ReadonlyArray<StudioPluginRecord>,
): ResolvedRightDockUtility[] {
  const activeTools = resolveActiveToolPlugins(registry, records);
  const utilities: ResolvedRightDockUtility[] = [];
  for (const { plugin, record } of activeTools) {
    if (!plugin.rightDockUtility) continue;
    const desktopOnly = Boolean(plugin.rightDockUtility.desktopOnly || plugin.desktopOnly);
    if (desktopOnly && isCapacitorRuntime()) continue;
    const manifestUtil = record.manifest.contributes?.rightDockUtility;
    const merged: StudioRightDockUtilityContribution = {
      ...plugin.rightDockUtility,
      desktopOnly,
      ...(manifestUtil
        ? {
            id: manifestUtil.id || plugin.rightDockUtility.id,
            label: manifestUtil.label || plugin.rightDockUtility.label,
            icon: normalizeUtilityIcon(
              manifestUtil.icon,
              plugin.rightDockUtility.icon,
            ),
            priority: manifestUtil.priority ?? plugin.rightDockUtility.priority,
            paneKind: manifestUtil.paneKind || plugin.rightDockUtility.paneKind,
            keepAlive: manifestUtil.keepAlive ?? plugin.rightDockUtility.keepAlive,
          }
        : {}),
    };
    utilities.push({
      plugin,
      record,
      utility: merged,
      priority: merged.priority ?? plugin.priority ?? 100,
    });
  }
  return utilities.sort((a, b) => b.priority - a.priority);
}

export interface ResolvedStatusBarItem {
  id: string;
  plugin: StudioToolPlugin | null;
  record: StudioPluginRecord | null;
  item: StudioStatusBarItemContribution;
  alignment: StudioStatusBarAlignment;
  priority: number;
  order: number;
  registrationIndex: number;
}

/** 解析核心状态栏项及已安装且启用插件声明的 statusBar 贡献项，按 priority 降序、order 升序、注册顺序排序 */
export function resolveActiveStatusBarItems(
  registry: StudioToolPluginRegistry,
  records?: ReadonlyArray<StudioPluginRecord>,
  options?: { isMobile?: boolean },
): ResolvedStatusBarItem[] {
  const isMobile = Boolean(options?.isMobile || isCapacitorRuntime());
  const resolved: ResolvedStatusBarItem[] = [];
  let seq = 0;

  for (const { item } of registry.listCoreStatusBarItems()) {
    const desktopOnly = Boolean(item.desktopOnly);
    if (desktopOnly && isMobile) continue;
    resolved.push({
      id: item.id,
      plugin: null,
      record: null,
      item,
      alignment: item.alignment ?? "right",
      priority: item.priority ?? 100,
      order: item.order ?? 100,
      registrationIndex: seq++,
    });
  }

  const activeTools = resolveActiveToolPlugins(registry, records);
  for (const { plugin, record } of activeTools) {
    const list: StudioStatusBarItemContribution[] = [];
    if (plugin.statusBar) list.push(plugin.statusBar);
    if (Array.isArray(plugin.statusBarItems)) list.push(...plugin.statusBarItems);
    for (const item of list) {
      const desktopOnly = Boolean(item.desktopOnly || plugin.desktopOnly);
      if (desktopOnly && isMobile) continue;
      resolved.push({
        id: `${plugin.id}:${item.id}`,
        plugin,
        record,
        item,
        alignment: item.alignment ?? "right",
        priority: item.priority ?? plugin.priority ?? 100,
        order: item.order ?? 100,
        registrationIndex: seq++,
      });
    }
  }

  return resolved.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.order !== b.order) return a.order - b.order;
    if (a.registrationIndex !== b.registrationIndex) return a.registrationIndex - b.registrationIndex;
    return a.id.localeCompare(b.id);
  });
}

export function useStatusBarItems(
  records?: ReadonlyArray<StudioPluginRecord>,
  options?: { isMobile?: boolean; registry?: StudioToolPluginRegistry },
): ResolvedStatusBarItem[] {
  const registry = options?.registry ?? defaultStudioToolPluginRegistry;
  useSyncExternalStore(registry.subscribe, registry.listPlugins, registry.listPlugins);
  useSyncExternalStore(
    registry.subscribe,
    registry.listCoreStatusBarItems,
    registry.listCoreStatusBarItems,
  );
  return resolveActiveStatusBarItems(registry, records, { isMobile: options?.isMobile });
}

export interface ResolvedLinkHandler {
  plugin: StudioToolPlugin | null;
  record: StudioPluginRecord | null;
  handlerId?: string;
  openInput: OpenRightDockPaneInput<Record<string, unknown>>;
}

function extractUrlScheme(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol.replace(/:$/, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** 解析可接管目标 URL 的最高优先级已启用插件或内置核心链接处理器（无匹配时返回 null，回退原生外链） */
export function resolveActiveLinkHandler(
  registry: StudioToolPluginRegistry,
  records: ReadonlyArray<StudioPluginRecord> | undefined,
  rawUrl: string,
  surface?: PluginLinkSurface,
): ResolvedLinkHandler | null {
  const scheme = extractUrlScheme(rawUrl);
  if (!scheme) return null;

  const candidates: Array<{
    priority: number;
    plugin: StudioToolPlugin | null;
    record: StudioPluginRecord | null;
    handlerId: string;
    handler: StudioLinkHandlerContribution;
  }> = [];

  for (const { id, handler } of registry.listCoreLinkHandlers()) {
    if (handler.desktopOnly && isCapacitorRuntime()) continue;
    const schemes = handler.schemes.map((s) => s.toLowerCase());
    if (!schemes.includes(scheme)) continue;
    if (surface && handler.surfaces && handler.surfaces.length > 0 && !handler.surfaces.includes(surface)) {
      continue;
    }
    if (handler.match && !handler.match(rawUrl)) continue;
    candidates.push({
      priority: handler.priority ?? 100,
      plugin: null,
      record: null,
      handlerId: id,
      handler,
    });
  }

  for (const { plugin, record } of resolveActiveToolPlugins(registry, records)) {
    const handler = plugin.linkHandler;
    if (!handler) continue;
    if ((handler.desktopOnly || plugin.desktopOnly) && isCapacitorRuntime()) continue;
    const manifestHandler = record.manifest.contributes?.linkHandler;
    const schemes = (manifestHandler?.schemes ?? handler.schemes).map((s) =>
      s.toLowerCase(),
    );
    if (!schemes.includes(scheme)) continue;
    const surfaces = manifestHandler?.surfaces ?? handler.surfaces;
    if (surface && surfaces && surfaces.length > 0 && !surfaces.includes(surface)) {
      continue;
    }
    if (handler.match && !handler.match(rawUrl)) continue;
    const priority = manifestHandler?.priority ?? handler.priority ?? plugin.priority ?? 100;
    candidates.push({ priority, plugin, record, handlerId: plugin.id, handler });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  const winner = candidates[0]!;
  return {
    plugin: winner.plugin,
    record: winner.record,
    handlerId: winner.handlerId,
    openInput: winner.handler.buildOpenPaneInput(rawUrl),
  };
}

/** 反查某右侧停靠标签页所属的插件 ID（零硬编码特定插件 ID） */
export function resolvePluginIdForRightDockTab(
  registry: StudioToolPluginRegistry,
  tab: Pick<RightDockTab, "kind" | "payload">,
): string | null {
  if (tab.kind === "plugin") {
    const p = tab.payload as Record<string, unknown>;
    return typeof p.pluginId === "string" && p.pluginId ? p.pluginId : null;
  }
  for (const plugin of registry.listPlugins()) {
    if (plugin.rightDockUtility?.paneKind === tab.kind) {
      return plugin.id;
    }
  }
  return null;
}

/** 将工具插件 ID 转换为右侧停靠打开指令（自动匹配插件声明的 utility paneKind） */
export function resolveRightDockOpenInputForToolPlugin(
  registry: StudioToolPluginRegistry,
  pluginId: string,
  payload?: Record<string, unknown> | null,
): OpenRightDockPaneInput<Record<string, unknown>> {
  const toolPlugin = registry.getPlugin(pluginId);
  if (toolPlugin?.rightDockUtility) {
    const util = toolPlugin.rightDockUtility;
    const hasUrl = Boolean(
      payload && typeof payload.url === "string" && payload.url.trim(),
    );
    return {
      kind: util.paneKind,
      singletonKey: util.singletonKey ?? util.id,
      payload: {
        ...(payload ?? {}),
        ...(hasUrl ? { navNonce: Date.now() } : {}),
      },
    };
  }
  return {
    kind: "plugin",
    singletonKey: `plugin:${pluginId}`,
    payload: { pluginId, pluginPayload: payload ?? null },
  };
}

export interface PluginUtilityBadge {
  count: number;
  tone?: "warning" | "accent" | "danger";
  label?: string;
}

const badgeListeners = new Set<() => void>();
let pluginUtilityBadges: Record<string, PluginUtilityBadge> = {};

function emitBadgeListeners(): void {
  for (const listener of badgeListeners) {
    listener();
  }
}

export function setPluginUtilityBadge(
  pluginId: string,
  badge: PluginUtilityBadge | null,
): void {
  const prev = pluginUtilityBadges[pluginId];
  if (!badge || badge.count <= 0) {
    if (!prev) return;
    const next = { ...pluginUtilityBadges };
    delete next[pluginId];
    pluginUtilityBadges = next;
    emitBadgeListeners();
    return;
  }
  const count = Math.floor(badge.count);
  if (
    prev &&
    prev.count === count &&
    prev.tone === badge.tone &&
    prev.label === badge.label
  ) {
    return;
  }
  pluginUtilityBadges = {
    ...pluginUtilityBadges,
    [pluginId]: { count, tone: badge.tone, label: badge.label },
  };
  emitBadgeListeners();
}

export function clearPluginUtilityBadges(): void {
  if (Object.keys(pluginUtilityBadges).length === 0) return;
  pluginUtilityBadges = {};
  emitBadgeListeners();
}

export function usePluginUtilityBadges(): Readonly<Record<string, PluginUtilityBadge>> {
  return useSyncExternalStore(
    (listener) => {
      badgeListeners.add(listener);
      return () => {
        badgeListeners.delete(listener);
      };
    },
    () => pluginUtilityBadges,
    () => pluginUtilityBadges,
  );
}

/** 将声明了 rightDockUtility + rightDockPanel 的工具插件自动同步注册到右侧栏面板注册表 */
export function syncToolPluginRightDockPanes(
  toolRegistry: StudioToolPluginRegistry,
  paneRegistry: RightDockPaneRegistry,
  renderUtilityPane: (props: {
    pluginId: string;
    active?: boolean;
    payload: Record<string, unknown>;
    wide: boolean;
    closeTab: () => void;
    toggleWide: () => void;
  }) => ReturnType<typeof Suspense>,
): void {
  for (const plugin of toolRegistry.listPlugins()) {
    const util = plugin.rightDockUtility;
    if (!util || !plugin.rightDockPanel) continue;
    paneRegistry.register<Record<string, unknown>>({
      kind: util.paneKind,
      defaultTitle: util.label,
      icon: util.icon,
      ariaLabel: util.ariaLabel ?? util.label,
      keepAlive: util.keepAlive ?? true,
      supportsWide: util.supportsWide ?? true,
      resolveSingletonKey: () => util.singletonKey ?? util.id,
      resolveTitle: util.resolveTitle
        ? (tab) => util.resolveTitle!({ kind: tab.kind, payload: tab.payload })
        : undefined,
      render: (ctx) =>
        renderUtilityPane({
          pluginId: plugin.id,
          active: ctx.active,
          payload: ctx.payload,
          wide: ctx.wide,
          closeTab: ctx.closeTab,
          toggleWide: ctx.toggleWide,
        }),
    });
  }
}

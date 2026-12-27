import { useSyncExternalStore, type ReactNode } from "react";
import {
  MarkdownPluginMetadataSchema,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import type {
  MarkdownBlockRenderProps,
  MarkdownBlockquoteRenderProps,
  MarkdownImageRenderProps,
  MarkdownInlineCodeRenderProps,
  MarkdownLinkRenderProps,
  MarkdownPluginSnapshot,
  MarkdownRenderContext,
  MarkdownRendererPlugin,
} from "./types";

export const MARKDOWN_PLUGINS_STORAGE_KEY = "gamestudio_markdown_plugins_v1";
const STORAGE_KEY = MARKDOWN_PLUGINS_STORAGE_KEY;

export interface MarkdownPluginMigrationPatch {
  pluginId: string;
  enabled: boolean;
}

export type MarkdownPluginSyncSourceRecord = Pick<
  StudioPluginRecord,
  "manifest" | "installed" | "enabled"
>;

interface RegistryOptions {
  persistStorageKey?: string | null;
}

export interface ResolvedPluginMatch<TRenderProps> {
  plugin: MarkdownRendererPlugin;
  isBlockLevel?: boolean;
  render: (props: TRenderProps) => ReactNode;
}

function readPersistedOverrides(
  storageKey: string | null | undefined,
): Record<string, boolean> {
  if (!storageKey || typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "boolean") {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedOverrides(
  storageKey: string | null | undefined,
  overrides: Record<string, boolean>,
): void {
  if (!storageKey || typeof window === "undefined") {
    return;
  }
  try {
    if (Object.keys(overrides).length === 0) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(overrides));
    }
  } catch {
    // 忽略受限环境下的存储写入异常
  }
}

/** 插件化 Markdown 渲染注册表：支持优先级排序、动态启停、故障隔离与零核心侵入扩展 */
export class MarkdownPluginRegistry {
  private readonly plugins = new Map<string, MarkdownRendererPlugin>();
  private readonly registrationOrder = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private readonly persistStorageKey: string | null;
  private enabledOverrides: Record<string, boolean>;
  private seq = 0;
  private cachedSnapshot: MarkdownPluginSnapshot[] = [];

  constructor(options?: RegistryOptions) {
    this.persistStorageKey = options?.persistStorageKey ?? null;
    this.enabledOverrides = readPersistedOverrides(this.persistStorageKey);
    this.rebuildSnapshot();
  }

  private rebuildSnapshot(): void {
    this.cachedSnapshot = this.listPlugins().map((plugin) => ({
      plugin,
      enabled: this.isEnabled(plugin.id),
    }));
  }

  private notify(): void {
    this.rebuildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  register(plugin: MarkdownRendererPlugin): this {
    const meta = MarkdownPluginMetadataSchema.parse({
      id: plugin.id,
      name: plugin.name,
      description: plugin.description,
      version: plugin.version,
      category: plugin.category,
      priority: plugin.priority,
      defaultEnabled: plugin.defaultEnabled,
      builtin: plugin.builtin,
    });
    const normalized: MarkdownRendererPlugin = {
      ...plugin,
      id: meta.id,
      name: meta.name,
      description: meta.description,
      version: meta.version,
      category: meta.category,
    };
    if (!this.registrationOrder.has(normalized.id)) {
      this.registrationOrder.set(normalized.id, ++this.seq);
    }
    this.plugins.set(normalized.id, normalized);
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

  getPlugin(pluginId: string): MarkdownRendererPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  listPlugins(): MarkdownRendererPlugin[] {
    return Array.from(this.plugins.values()).sort((a, b) => {
      const pa = a.priority ?? 100;
      const pb = b.priority ?? 100;
      if (pb !== pa) return pb - pa;
      const oa = this.registrationOrder.get(a.id) ?? 0;
      const ob = this.registrationOrder.get(b.id) ?? 0;
      return oa - ob;
    });
  }

  isEnabled(pluginId: string): boolean {
    if (pluginId in this.enabledOverrides) {
      return Boolean(this.enabledOverrides[pluginId]);
    }
    const plugin = this.plugins.get(pluginId);
    return plugin?.defaultEnabled !== false;
  }

  setEnabled(pluginId: string, enabled: boolean): void {
    const plugin = this.plugins.get(pluginId);
    const defaultVal = plugin?.defaultEnabled !== false;
    if (enabled === defaultVal) {
      if (!(pluginId in this.enabledOverrides)) return;
      const next = { ...this.enabledOverrides };
      delete next[pluginId];
      this.enabledOverrides = next;
    } else {
      if (this.enabledOverrides[pluginId] === enabled) return;
      this.enabledOverrides = { ...this.enabledOverrides, [pluginId]: enabled };
    }
    writePersistedOverrides(this.persistStorageKey, this.enabledOverrides);
    this.notify();
  }

  resetEnabledState(): void {
    if (Object.keys(this.enabledOverrides).length === 0) {
      writePersistedOverrides(this.persistStorageKey, {});
      return;
    }
    this.enabledOverrides = {};
    writePersistedOverrides(this.persistStorageKey, {});
    this.notify();
  }

  /**
   * 接收外部（服务端 studio_plugins）启停状态映射并同步至内存注册表。
   * 不写入 localStorage，以保留旧本地覆盖值供一次性迁移流程读取后清理。
   */
  syncExternalEnabledStates(
    states: Readonly<Record<string, boolean>> | null | undefined,
  ): boolean {
    if (!states || typeof states !== "object" || Array.isArray(states)) {
      return false;
    }

    const next: Record<string, boolean> = { ...this.enabledOverrides };
    let overridesChanged = false;

    for (const [pluginId, enabled] of Object.entries(states)) {
      if (typeof enabled !== "boolean") continue;
      const plugin = this.plugins.get(pluginId);
      if (plugin) {
        const defaultVal = plugin.defaultEnabled !== false;
        if (enabled === defaultVal) {
          if (pluginId in next) {
            delete next[pluginId];
            overridesChanged = true;
          }
        } else if (next[pluginId] !== enabled) {
          next[pluginId] = enabled;
          overridesChanged = true;
        }
      } else if (next[pluginId] !== enabled) {
        next[pluginId] = enabled;
        overridesChanged = true;
      }
    }

    if (!overridesChanged) {
      return false;
    }

    const prevEnabledById = new Map<string, boolean>();
    for (const item of this.cachedSnapshot) {
      prevEnabledById.set(item.plugin.id, item.enabled);
    }

    this.enabledOverrides = next;

    let snapshotChanged = false;
    for (const pluginId of this.plugins.keys()) {
      if (prevEnabledById.get(pluginId) !== this.isEnabled(pluginId)) {
        snapshotChanged = true;
        break;
      }
    }

    if (snapshotChanged) {
      this.notify();
    }
    return true;
  }

  getActivePlugins(): MarkdownRendererPlugin[] {
    return this.listPlugins().filter((p) => this.isEnabled(p.id));
  }

  getSnapshot = (): MarkdownPluginSnapshot[] => {
    return this.cachedSnapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 执行各启用插件的 Markdown 文本预处理（单插件报错自动跳过隔离） */
  preprocess(markdown: string, context: MarkdownRenderContext): string {
    let current = markdown;
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.preprocessMarkdown) continue;
      try {
        const next = plugin.preprocessMarkdown(current, context);
        if (typeof next === "string") {
          current = next;
        }
      } catch {
        // 隔离异常插件的预处理，保证文档继续安全渲染
      }
    }
    return current;
  }

  resolveCodeBlock(
    language: string,
    code: string,
    meta: string | undefined,
    context: MarkdownRenderContext,
  ): ResolvedPluginMatch<MarkdownBlockRenderProps> | null {
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.codeBlock) continue;
      try {
        if (plugin.codeBlock.match(language, code, meta, context)) {
          return { plugin, render: plugin.codeBlock.render };
        }
      } catch {
        // match 报错不阻塞其余插件
      }
    }
    return null;
  }

  resolveEmbed(
    resolvedSrc: string,
    rawSrc: string,
    alt: string,
    context: MarkdownRenderContext,
  ): ResolvedPluginMatch<MarkdownImageRenderProps> | null {
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.embed) continue;
      try {
        if (plugin.embed.match(resolvedSrc, rawSrc, alt, context)) {
          return { plugin, render: plugin.embed.render };
        }
      } catch {
        // ignore match failure
      }
    }
    return null;
  }

  resolveLink(
    resolvedHref: string,
    rawHref: string,
    text: string,
    context: MarkdownRenderContext,
  ): ResolvedPluginMatch<MarkdownLinkRenderProps> | null {
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.link) continue;
      try {
        if (plugin.link.match(resolvedHref, rawHref, text, context)) {
          return {
            plugin,
            isBlockLevel: plugin.link.isBlockLevel,
            render: plugin.link.render,
          };
        }
      } catch {
        // ignore match failure
      }
    }
    return null;
  }

  resolveBlockquote(
    rawText: string,
    context: MarkdownRenderContext,
  ): ResolvedPluginMatch<MarkdownBlockquoteRenderProps> | null {
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.blockquote) continue;
      try {
        if (plugin.blockquote.match(rawText, context)) {
          return { plugin, render: plugin.blockquote.render };
        }
      } catch {
        // ignore match failure
      }
    }
    return null;
  }

  resolveInlineCode(
    code: string,
    context: MarkdownRenderContext,
  ): ResolvedPluginMatch<MarkdownInlineCodeRenderProps> | null {
    for (const plugin of this.getActivePlugins()) {
      if (!plugin.inlineCode) continue;
      try {
        if (plugin.inlineCode.match(code, context)) {
          return { plugin, render: plugin.inlineCode.render };
        }
      } catch {
        // ignore match failure
      }
    }
    return null;
  }
}

/** 从服务端插件记录中提取全部 markdown_renderer 的有效启停映射（installed && enabled） */
export function extractMarkdownPluginEnabledStates(
  records: ReadonlyArray<MarkdownPluginSyncSourceRecord> | null | undefined,
): Record<string, boolean> {
  if (!records || records.length === 0) {
    return {};
  }
  const out: Record<string, boolean> = {};
  for (const rec of records) {
    if (rec.manifest?.kind !== "markdown_renderer") continue;
    out[rec.manifest.id] = Boolean(rec.installed && rec.enabled);
  }
  return out;
}

/** 比对旧本地覆盖开关与服务端记录，仅输出需要一次性迁移的 PATCH 列表 */
export function computeLegacyMarkdownPluginMigrations(
  legacyOverrides: Readonly<Record<string, boolean>> | null | undefined,
  serverRecords: ReadonlyArray<MarkdownPluginSyncSourceRecord> | null | undefined,
): MarkdownPluginMigrationPatch[] {
  if (!legacyOverrides || !serverRecords || serverRecords.length === 0) {
    return [];
  }
  const patches: MarkdownPluginMigrationPatch[] = [];
  for (const rec of serverRecords) {
    if (rec.manifest?.kind !== "markdown_renderer") continue;
    const pluginId = rec.manifest.id;
    const legacyVal = legacyOverrides[pluginId];
    if (typeof legacyVal !== "boolean") continue;
    const defaultVal = rec.manifest.defaultEnabled !== false;
    if (legacyVal === defaultVal) continue;
    const serverVal = Boolean(rec.installed && rec.enabled);
    if (serverVal === legacyVal) continue;
    patches.push({ pluginId, enabled: legacyVal });
  }
  return patches;
}

/** 安全读取旧 localStorage（gamestudio_markdown_plugins_v1）中的布尔覆盖开关 */
export function readLegacyMarkdownPluginOverrides(
  storageKey: string = MARKDOWN_PLUGINS_STORAGE_KEY,
  storage?: Pick<Storage, "getItem"> | null,
): Record<string, boolean> {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null;
  if (!target || !storageKey) {
    return {};
  }
  try {
    const raw = target.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "boolean") {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** 安全清理旧 localStorage（gamestudio_markdown_plugins_v1）开关记录 */
export function clearLegacyMarkdownPluginOverrides(
  storageKey: string = MARKDOWN_PLUGINS_STORAGE_KEY,
  storage?: Pick<Storage, "removeItem"> | null,
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null;
  if (!target || !storageKey) {
    return;
  }
  try {
    target.removeItem(storageKey);
  } catch {
    // 忽略受限环境下的存储异常
  }
}

/** 读取旧本地覆盖项并计算待上云的一次性迁移补丁列表 */
export function collectPendingLegacyMarkdownPluginMigrations(
  serverRecords: ReadonlyArray<MarkdownPluginSyncSourceRecord> | null | undefined,
  options?: {
    storageKey?: string;
    storage?: Pick<Storage, "getItem"> | null;
  },
): MarkdownPluginMigrationPatch[] {
  const legacyOverrides = readLegacyMarkdownPluginOverrides(
    options?.storageKey ?? MARKDOWN_PLUGINS_STORAGE_KEY,
    options?.storage,
  );
  return computeLegacyMarkdownPluginMigrations(legacyOverrides, serverRecords);
}

export function createMarkdownPluginRegistry(options?: {
  plugins?: readonly MarkdownRendererPlugin[];
  persistStorageKey?: string | null;
}): MarkdownPluginRegistry {
  const registry = new MarkdownPluginRegistry({
    persistStorageKey: options?.persistStorageKey ?? null,
  });
  for (const plugin of options?.plugins ?? []) {
    registry.register(plugin);
  }
  return registry;
}

export const defaultMarkdownPluginRegistry = createMarkdownPluginRegistry({
  persistStorageKey: STORAGE_KEY,
});

export function useMarkdownPlugins(
  registry: MarkdownPluginRegistry = defaultMarkdownPluginRegistry,
): MarkdownPluginSnapshot[] {
  return useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  );
}

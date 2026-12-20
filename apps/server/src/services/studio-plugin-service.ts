import type Database from "better-sqlite3";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  ListStudioPluginsQuerySchema,
  RegisterStudioPluginInputSchema,
  StudioPluginManifestSchema,
  UpdateStudioPluginStateSchema,
  type ListStudioPluginsQuery,
  type RegisterStudioPluginInput,
  type StudioPluginManifest,
  type StudioPluginRecord,
  type StudioPluginStatus,
  type UpdateStudioPluginState,
} from "@gamestudio/protocol";
import { ServiceError, parseJson, stringifyJson } from "./json-helpers.js";

interface StudioPluginRow {
  id: string;
  manifest_json: string;
  source: string;
  kind: string;
  installed: number;
  enabled: number;
  config_json: string;
  installed_at: number | null;
  created_at: number;
  updated_at: number;
}

interface ProjectPluginConfigRow {
  project_id: string;
  plugin_id: string;
  config_json: string;
  updated_at: number;
}

function resolvePluginStatus(
  installed: boolean,
  enabled: boolean,
): StudioPluginStatus {
  if (!installed) {
    return "not_installed";
  }
  return enabled ? "active" : "disabled";
}

function mapPluginRow(row: StudioPluginRow): StudioPluginRecord {
  const manifest = StudioPluginManifestSchema.parse(
    parseJson<Record<string, unknown>>(row.manifest_json, {}),
  );
  const installed = row.installed === 1;
  const enabled = installed && row.enabled === 1;
  const config = parseJson<Record<string, unknown>>(row.config_json, {});
  return {
    manifest,
    installed,
    enabled,
    status: resolvePluginStatus(installed, enabled),
    config,
    installedAt: row.installed_at ?? null,
    updatedAt: row.updated_at,
  };
}

function parseBoolFlag(
  value: boolean | string | undefined,
): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (value === "1" || value === "true") {
    return true;
  }
  if (value === "0" || value === "false") {
    return false;
  }
  return undefined;
}

/** 工作室统一插件注册表与商店持久化服务 */
export class StudioPluginService {
  constructor(private readonly db: Database.Database) {}

  /** 确保全部内置插件清单已同步写入 SQLite 注册表（保留用户启停与配置） */
  ensureBuiltinPluginsSeeded(): void {
    this.syncPluginManifests(BUILTIN_STUDIO_PLUGIN_MANIFESTS);
  }

  /** 将一组插件清单幂等同步写入 SQLite 注册表（保留用户启停与有效配置，支持清洗废弃配置键） */
  syncPluginManifests(
    manifests: ReadonlyArray<StudioPluginManifest>,
    options?: {
      sanitizeConfigKeysByPluginId?: Record<string, ReadonlyArray<string>>;
    },
  ): void {
    const now = Date.now();
    const selectStmt = this.db.prepare(
      "SELECT id, manifest_json, source, kind, installed, enabled, config_json, installed_at, created_at, updated_at FROM studio_plugins WHERE id = ? LIMIT 1",
    );
    const insertStmt = this.db.prepare(
      `INSERT INTO studio_plugins (
         id, manifest_json, source, kind, installed, enabled, config_json,
         installed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const updateManifestStmt = this.db.prepare(
      `UPDATE studio_plugins
       SET manifest_json = ?, source = ?, kind = ?, config_json = ?, updated_at = ?
       WHERE id = ?`,
    );
    const upgradeDefaultInstalledStmt = this.db.prepare(
      `UPDATE studio_plugins
       SET manifest_json = ?, source = ?, kind = ?, installed = 1, enabled = ?, config_json = ?, installed_at = ?, updated_at = ?
       WHERE id = ?`,
    );

    const tx = this.db.transaction(() => {
      for (const manifest of manifests) {
        const manifestJson = stringifyJson(manifest);
        const existing = selectStmt.get(manifest.id) as
          | {
              id: string;
              manifest_json: string;
              source: string;
              kind: string;
              installed: number;
              enabled: number;
              config_json: string;
              installed_at: number | null;
              created_at: number;
              updated_at: number;
            }
          | undefined;
        if (!existing) {
          const initialConfig: Record<string, unknown> = {};
          for (const field of manifest.settingsSchema) {
            if (field.defaultValue !== undefined) {
              initialConfig[field.key] = field.defaultValue;
            }
          }
          insertStmt.run(
            manifest.id,
            manifestJson,
            manifest.source,
            manifest.kind,
            manifest.defaultInstalled ? 1 : 0,
            manifest.defaultInstalled && manifest.defaultEnabled ? 1 : 0,
            stringifyJson(initialConfig),
            manifest.defaultInstalled ? now : null,
            now,
            now,
          );
        } else {
          const oldManifest = parseJson<{ defaultInstalled?: boolean }>(
            existing.manifest_json,
            {},
          );
          const sanitizeKeys =
            options?.sanitizeConfigKeysByPluginId?.[manifest.id] ?? [];
          let nextConfigJson = existing.config_json;
          let configChanged = false;
          if (sanitizeKeys.length > 0) {
            const parsedConfig = parseJson<Record<string, unknown>>(
              existing.config_json,
              {},
            );
            for (const key of sanitizeKeys) {
              if (Object.prototype.hasOwnProperty.call(parsedConfig, key)) {
                delete parsedConfig[key];
                configChanged = true;
              }
            }
            if (configChanged) {
              nextConfigJson = stringifyJson(parsedConfig);
            }
          }

          const shouldUpgradeUntouchedDefaultInstall =
            oldManifest.defaultInstalled === false &&
            manifest.defaultInstalled === true &&
            existing.installed === 0 &&
            existing.installed_at === null &&
            existing.updated_at === existing.created_at;

          if (shouldUpgradeUntouchedDefaultInstall) {
            upgradeDefaultInstalledStmt.run(
              manifestJson,
              manifest.source,
              manifest.kind,
              manifest.defaultEnabled ? 1 : 0,
              nextConfigJson,
              now,
              now,
              manifest.id,
            );
          } else if (
            existing.manifest_json !== manifestJson ||
            existing.source !== manifest.source ||
            existing.kind !== manifest.kind ||
            configChanged
          ) {
            updateManifestStmt.run(
              manifestJson,
              manifest.source,
              manifest.kind,
              nextConfigJson,
              now,
              manifest.id,
            );
          }
        }
      }
    });

    tx();
  }

  listPlugins(rawQuery: ListStudioPluginsQuery = {}): StudioPluginRecord[] {
    const query = ListStudioPluginsQuerySchema.parse(rawQuery);
    const rows = this.db
      .prepare("SELECT * FROM studio_plugins ORDER BY created_at ASC")
      .all() as StudioPluginRow[];

    let records = rows.map(mapPluginRow);

    if (query.kind && query.kind !== "all") {
      records = records.filter((r) => r.manifest.kind === query.kind);
    }
    if (query.engineType && query.engineType !== "all") {
      records = records.filter((r) =>
        r.manifest.engineTypes.includes(query.engineType as never),
      );
    }
    const installedOnly = parseBoolFlag(query.installedOnly);
    if (installedOnly === true) {
      records = records.filter((r) => r.installed);
    } else if (installedOnly === false) {
      records = records.filter((r) => !r.installed);
    }
    if (query.q && query.q.trim()) {
      const needle = query.q.trim().toLowerCase();
      records = records.filter((r) => {
        const hay = [
          r.manifest.id,
          r.manifest.name,
          r.manifest.description,
          ...r.manifest.tags,
          ...r.manifest.engineTypes,
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    records.sort((a, b) => {
      if (a.manifest.source === "builtin" && b.manifest.source !== "builtin") {
        return -1;
      }
      if (a.manifest.source !== "builtin" && b.manifest.source === "builtin") {
        return 1;
      }
      if (b.manifest.priority !== a.manifest.priority) {
        return b.manifest.priority - a.manifest.priority;
      }
      return a.manifest.name.localeCompare(b.manifest.name, "zh-CN");
    });

    return records;
  }

  getPlugin(pluginId: string): StudioPluginRecord | null {
    const row = this.db
      .prepare("SELECT * FROM studio_plugins WHERE id = ? LIMIT 1")
      .get(pluginId) as StudioPluginRow | undefined;
    return row ? mapPluginRow(row) : null;
  }

  requirePlugin(pluginId: string): StudioPluginRecord {
    const plugin = this.getPlugin(pluginId);
    if (!plugin) {
      throw new ServiceError(
        `Plugin '${pluginId}' not found`,
        404,
        "PLUGIN_NOT_FOUND",
      );
    }
    return plugin;
  }

  isPluginActive(pluginId: string): boolean {
    const plugin = this.getPlugin(pluginId);
    return Boolean(plugin && plugin.installed && plugin.enabled);
  }

  updatePluginState(
    pluginId: string,
    rawPatch: UpdateStudioPluginState,
  ): StudioPluginRecord {
    const existing = this.requirePlugin(pluginId);
    const parsed = UpdateStudioPluginStateSchema.safeParse(rawPatch);
    if (!parsed.success) {
      throw new ServiceError(
        parsed.error.issues.map((i) => i.message).join("; ") ||
          "Invalid plugin state update",
        400,
        "INVALID_PLUGIN_UPDATE",
      );
    }
    const patch = parsed.data;
    const now = Date.now();

    const nextInstalled =
      patch.installed !== undefined ? patch.installed : existing.installed;

    if (!nextInstalled && patch.enabled === true) {
      throw new ServiceError(
        `Plugin '${pluginId}' must be installed before enabling`,
        409,
        "PLUGIN_NOT_INSTALLED",
      );
    }

    let nextEnabled: boolean;
    if (!nextInstalled) {
      nextEnabled = false;
    } else if (patch.enabled !== undefined) {
      nextEnabled = patch.enabled;
    } else if (!existing.installed && nextInstalled) {
      nextEnabled = existing.manifest.defaultEnabled;
    } else {
      nextEnabled = existing.enabled;
    }

    const nextInstalledAt = nextInstalled
      ? existing.installedAt ?? now
      : null;

    const nextConfig =
      patch.config !== undefined
        ? { ...existing.config, ...patch.config }
        : existing.config;

    this.db
      .prepare(
        `UPDATE studio_plugins
         SET installed = ?, enabled = ?, config_json = ?, installed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextInstalled ? 1 : 0,
        nextEnabled ? 1 : 0,
        stringifyJson(nextConfig),
        nextInstalledAt,
        now,
        pluginId,
      );

    return this.requirePlugin(pluginId);
  }

  registerCustomPlugin(
    rawInput: RegisterStudioPluginInput,
  ): StudioPluginRecord {
    const parsed = RegisterStudioPluginInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ServiceError(
        parsed.error.issues.map((i) => i.message).join("; ") ||
          "Invalid plugin registration manifest",
        400,
        "INVALID_PLUGIN_MANIFEST",
      );
    }
    const input = parsed.data;
    if (this.getPlugin(input.id)) {
      throw new ServiceError(
        `Plugin '${input.id}' is already registered`,
        409,
        "PLUGIN_ALREADY_EXISTS",
      );
    }

    const manifest: StudioPluginManifest = StudioPluginManifestSchema.parse({
      id: input.id,
      name: input.name,
      description: input.description,
      version: input.version ?? "1.0.0",
      author: input.author ?? "Custom",
      icon: input.icon ?? "blocks",
      kind: input.kind,
      source: "custom",
      engineTypes: input.engineTypes,
      capabilities: input.capabilities ?? ["html5_sandbox"],
      tags: input.tags ?? [],
      priority: input.priority ?? 100,
      defaultInstalled: input.autoInstall,
      defaultEnabled: input.autoEnable,
      removable: true,
      previewSubdirs: input.previewSubdirs ?? ["dist", "build", "export/web"],
      settingsSchema: input.settingsSchema ?? [],
    });

    const now = Date.now();
    const installed = input.autoInstall;
    const enabled = installed && input.autoEnable;
    const initialConfig: Record<string, unknown> = {};
    for (const field of manifest.settingsSchema) {
      if (field.defaultValue !== undefined) {
        initialConfig[field.key] = field.defaultValue;
      }
    }

    this.db
      .prepare(
        `INSERT INTO studio_plugins (
           id, manifest_json, source, kind, installed, enabled, config_json,
           installed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        manifest.id,
        stringifyJson(manifest),
        manifest.source,
        manifest.kind,
        installed ? 1 : 0,
        enabled ? 1 : 0,
        stringifyJson(initialConfig),
        installed ? now : null,
        now,
        now,
      );

    return this.requirePlugin(manifest.id);
  }

  removeCustomPlugin(pluginId: string): void {
    const existing = this.requirePlugin(pluginId);
    if (existing.manifest.source === "builtin" || !existing.manifest.removable) {
      throw new ServiceError(
        `Built-in plugin '${pluginId}' cannot be removed from registry`,
        400,
        "BUILTIN_PLUGIN_IMMUTABLE",
      );
    }
    this.db.prepare("DELETE FROM studio_plugins WHERE id = ?").run(pluginId);
  }

  getProjectPluginConfig(
    projectId: string,
    pluginId: string,
  ): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT * FROM project_plugin_configs
         WHERE project_id = ? AND plugin_id = ?
         LIMIT 1`,
      )
      .get(projectId, pluginId) as ProjectPluginConfigRow | undefined;
    return row ? parseJson<Record<string, unknown>>(row.config_json, {}) : {};
  }

  setProjectPluginConfig(
    projectId: string,
    pluginId: string,
    patch: Record<string, unknown>,
  ): Record<string, unknown> {
    this.requirePlugin(pluginId);
    const current = this.getProjectPluginConfig(projectId, pluginId);
    const merged: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined) {
        delete merged[k];
      } else {
        merged[k] = v;
      }
    }
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO project_plugin_configs (project_id, plugin_id, config_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id, plugin_id) DO UPDATE SET
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`,
      )
      .run(projectId, pluginId, stringifyJson(merged), now);
    return merged;
  }
}

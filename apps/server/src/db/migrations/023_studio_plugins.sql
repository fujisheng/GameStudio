-- GameStudio 升级迁移 023：统一插件平台、插件商店注册表与项目级插件配置

CREATE TABLE IF NOT EXISTS studio_plugins (
  id TEXT PRIMARY KEY,
  manifest_json TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'custom'
    CHECK (source IN ('builtin', 'local', 'custom')),
  kind TEXT NOT NULL DEFAULT 'game_preview'
    CHECK (kind IN ('game_preview', 'markdown_renderer', 'tool', 'engine_adapter')),
  installed INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  installed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_studio_plugins_kind_enabled
  ON studio_plugins(kind, installed, enabled);

CREATE TABLE IF NOT EXISTS project_plugin_configs (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL REFERENCES studio_plugins(id) ON DELETE CASCADE,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, plugin_id)
);

CREATE INDEX IF NOT EXISTS idx_project_plugin_configs_plugin
  ON project_plugin_configs(plugin_id);

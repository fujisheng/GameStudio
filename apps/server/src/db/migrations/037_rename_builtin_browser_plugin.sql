-- GameStudio 升级迁移 037：内置浏览器插件 ID 从 gs.ego-browser 平滑迁移至 gs.browser
-- 严格按外键依赖顺序执行（先插入新主行 -> 再迁移子表外键 -> 最后清理旧主行），避免 ON DELETE CASCADE 丢失项目配置。

INSERT OR IGNORE INTO studio_plugins (
  id,
  manifest_json,
  source,
  kind,
  installed,
  enabled,
  config_json,
  installed_at,
  created_at,
  updated_at
)
SELECT
  'gs.browser',
  CASE
    WHEN json_valid(manifest_json) THEN json_set(manifest_json, '$.id', 'gs.browser')
    ELSE manifest_json
  END,
  source,
  kind,
  installed,
  enabled,
  config_json,
  installed_at,
  created_at,
  updated_at
FROM studio_plugins
WHERE id = 'gs.ego-browser';

UPDATE OR IGNORE project_plugin_configs
SET plugin_id = 'gs.browser'
WHERE plugin_id = 'gs.ego-browser';

DELETE FROM project_plugin_configs
WHERE plugin_id = 'gs.ego-browser';

DELETE FROM studio_plugins
WHERE id = 'gs.ego-browser';

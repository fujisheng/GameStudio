-- GameStudio 迁移 009：自建外网中转服务器（Relay）出站隧道配置表
-- 注意：relay_url 与 relay_secret 默认留空，严禁硬编码服务器地址或凭据，仅经设置中心注入。

CREATE TABLE IF NOT EXISTS relay_config (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  relay_url TEXT NOT NULL DEFAULT '',
  node_id TEXT NOT NULL,
  node_name TEXT NOT NULL DEFAULT '',
  relay_secret TEXT NOT NULL DEFAULT '',
  client_access_token TEXT NOT NULL,
  allow_insecure_lan INTEGER NOT NULL DEFAULT 0 CHECK (allow_insecure_lan IN (0, 1)),
  updated_at INTEGER NOT NULL
);

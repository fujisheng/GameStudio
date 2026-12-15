-- GameStudio 迁移 011：手机局域网自发现配对授权与已记住设备管理表
-- 说明：仅持久化最小设备标识、pollSecret 哈希与关联会话哈希，不存储明文会话令牌。

CREATE TABLE IF NOT EXISTS lan_pairing_requests (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  device_platform TEXT NOT NULL CHECK (device_platform IN ('android', 'ios', 'web', 'desktop')),
  device_model TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  client_ip TEXT NOT NULL DEFAULT '',
  verification_code TEXT NOT NULL,
  poll_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  approved_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  issued_device_record_id TEXT NULL,
  issued_session_token_enc TEXT NULL,
  token_claimed_at INTEGER NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lan_pairing_requests_status_created
  ON lan_pairing_requests(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lan_pairing_requests_device
  ON lan_pairing_requests(device_id, created_at DESC);

CREATE TABLE IF NOT EXISTS paired_devices (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  device_name TEXT NOT NULL,
  device_platform TEXT NOT NULL CHECK (device_platform IN ('android', 'ios', 'web', 'desktop')),
  device_model TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL,
  last_ip TEXT NOT NULL DEFAULT '',
  last_seen_at INTEGER NOT NULL,
  approved_at INTEGER NOT NULL,
  revoked_at INTEGER NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paired_devices_revoked_approved
  ON paired_devices(revoked_at, approved_at DESC);

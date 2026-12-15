-- GameStudio 升级迁移 010：订阅额度/周期上限可选配置表（用于未开放远端额度接口的订阅手动登记上限与周期）

CREATE TABLE IF NOT EXISTS subscription_quota_configs (
  provider_id TEXT PRIMARY KEY,
  plan_label TEXT,
  quota_unit TEXT
    CHECK (quota_unit IS NULL OR quota_unit IN ('usd', 'tokens', 'requests', 'credits', 'percent')),
  quota_limit REAL
    CHECK (quota_limit IS NULL OR quota_limit >= 0),
  reset_cycle TEXT NOT NULL DEFAULT 'unknown'
    CHECK (reset_cycle IN ('hourly', 'rolling_5h', 'daily', 'weekly', 'monthly', 'billing_cycle', 'unknown')),
  note TEXT,
  updated_at INTEGER NOT NULL
);

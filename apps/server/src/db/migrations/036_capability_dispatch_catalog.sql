-- GameStudio 升级迁移 036：能力驱动模型目录、能力档位梯队、任务活动路由与调度决策回执

ALTER TABLE studio_settings ADD COLUMN dispatch_schema_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE studio_settings ADD COLUMN model_catalog_overrides_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE studio_settings ADD COLUMN capability_pools_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE studio_settings ADD COLUMN activity_routing_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE studio_settings ADD COLUMN dispatch_preset TEXT NOT NULL DEFAULT 'balanced';

ALTER TABLE scheduling_tickets ADD COLUMN activity_id TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduling_tickets ADD COLUMN task_difficulty TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE scheduling_tickets ADD COLUMN required_capabilities_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE scheduling_tickets ADD COLUMN dispatch_decision_json TEXT;

-- GameStudio 升级迁移 014：按任务类型配置 CLI/模型路由与工单路由元数据持久化

ALTER TABLE studio_settings ADD COLUMN task_routing_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE scheduling_tickets ADD COLUMN task_type TEXT NOT NULL DEFAULT 'coding';
ALTER TABLE scheduling_tickets ADD COLUMN model_tier TEXT NOT NULL DEFAULT 't2';
ALTER TABLE scheduling_tickets ADD COLUMN model_source TEXT NOT NULL DEFAULT 'executor_default';

ALTER TABLE orca_worker_jobs ADD COLUMN task_type TEXT NOT NULL DEFAULT 'coding';

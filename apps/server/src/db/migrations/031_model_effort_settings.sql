-- GameStudio 升级迁移 031：设置中心与工单模型推理档位（effort / thought_level）持久化

ALTER TABLE studio_settings ADD COLUMN dispatcher_effort TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN worker_effort TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduling_tickets ADD COLUMN model_effort TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduling_assignments ADD COLUMN model_effort TEXT NOT NULL DEFAULT '';

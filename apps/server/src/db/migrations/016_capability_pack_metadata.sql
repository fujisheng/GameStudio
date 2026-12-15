-- GameStudio 升级迁移 016：能力包结构化路由元数据（适用引擎/任务类型/品类/来源协议/外部工具降级说明）
ALTER TABLE skills ADD COLUMN engines_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE skills ADD COLUMN task_types_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE skills ADD COLUMN genres_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE skills ADD COLUMN license TEXT;
ALTER TABLE skills ADD COLUMN upstream TEXT;
ALTER TABLE skills ADD COLUMN external_tools_json TEXT NOT NULL DEFAULT '[]';

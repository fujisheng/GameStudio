-- GameStudio 升级迁移 019：Capability Pack v2 五位一体结构化元数据（引擎定位/所属角色/CLI/CUI/UI/三层提示词）
ALTER TABLE skills ADD COLUMN engine_role TEXT;
ALTER TABLE skills ADD COLUMN owner_role TEXT;
ALTER TABLE skills ADD COLUMN cli_spec_json TEXT;
ALTER TABLE skills ADD COLUMN cui_spec_json TEXT;
ALTER TABLE skills ADD COLUMN ui_spec_json TEXT;
ALTER TABLE skills ADD COLUMN prompt_layers_json TEXT;

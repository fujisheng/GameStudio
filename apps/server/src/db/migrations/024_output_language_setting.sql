-- GameStudio 升级迁移 024：全局输出语言设置（约束总控与所有 Worker 后续输出语言）

ALTER TABLE studio_settings
  ADD COLUMN output_language TEXT NOT NULL DEFAULT 'zh-CN';

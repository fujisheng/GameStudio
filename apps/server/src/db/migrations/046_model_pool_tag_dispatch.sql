-- GameStudio 升级迁移 046：v3.1 先选模型（全站隐藏）+ 能力矩阵动态调度
ALTER TABLE studio_settings ADD COLUMN model_pool_json TEXT NOT NULL DEFAULT '{}';

-- GameStudio 升级迁移 047：工作项生命周期阶段单列增量扩展（D5，零表重建，向后兼容 Mobile OTA 0.5.0）
ALTER TABLE work_items ADD COLUMN lifecycle_stage TEXT;

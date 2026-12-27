-- GameStudio 升级迁移 048：用户可配置职位/头衔单列增量扩展（零表重建，向后兼容 Mobile OTA 0.5.0）
ALTER TABLE users ADD COLUMN role_title TEXT;

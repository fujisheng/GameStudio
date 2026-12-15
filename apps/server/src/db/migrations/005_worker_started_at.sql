-- GameStudio 升级迁移 005：为 orca_worker_jobs 增加实际启动时间 started_at（区分排队时长与真实执行耗时）

ALTER TABLE orca_worker_jobs ADD COLUMN started_at INTEGER;

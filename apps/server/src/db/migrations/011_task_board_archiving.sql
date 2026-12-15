-- GameStudio 升级迁移 010：任务看板软删除归档支持（orca_worker_jobs / scheduling_tickets / tasks）

ALTER TABLE orca_worker_jobs ADD COLUMN archived_at INTEGER;
ALTER TABLE orca_worker_jobs ADD COLUMN archived_reason TEXT;

ALTER TABLE scheduling_tickets ADD COLUMN archived_at INTEGER;
ALTER TABLE scheduling_tickets ADD COLUMN archived_reason TEXT;

ALTER TABLE tasks ADD COLUMN archived_at INTEGER;
ALTER TABLE tasks ADD COLUMN archived_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_project_archived
  ON orca_worker_jobs(project_id, archived_at, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_project_archived
  ON scheduling_tickets(project_id, archived_at, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_tasks_project_archived
  ON tasks(project_id, archived_at, created_at ASC);

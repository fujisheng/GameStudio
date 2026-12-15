-- GameStudio 升级迁移 007：Worker 执行器/模型运行时溯源与执行过程协作网事件表

ALTER TABLE orca_worker_jobs ADD COLUMN model_source TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN runtime_detected_model TEXT;

CREATE TABLE IF NOT EXISTS dispatch_execution_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  capsule_message_id TEXT,
  job_id TEXT,
  kind TEXT NOT NULL,
  from_node_id TEXT NOT NULL,
  to_node_id TEXT,
  actor_role TEXT NOT NULL,
  agent_id TEXT,
  model_id TEXT,
  effective_model_label TEXT,
  model_tier TEXT,
  title TEXT NOT NULL,
  detail_md TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispatch_exec_events_project_created
  ON dispatch_execution_events(project_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dispatch_exec_events_project_capsule
  ON dispatch_execution_events(project_id, capsule_message_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dispatch_exec_events_job
  ON dispatch_execution_events(job_id, created_at ASC);

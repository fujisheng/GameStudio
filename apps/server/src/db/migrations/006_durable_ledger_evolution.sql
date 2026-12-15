-- GameStudio 升级迁移 006：长周期账本、持久化恢复、分级降本引擎与受控自进化

-- 1. 工作台设置：快速路由、T1/T2/T3 分级模型、预算护栏、卡死超时与进化策略
ALTER TABLE studio_settings ADD COLUMN fast_path_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE studio_settings ADD COLUMN fast_router_base_url TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN fast_router_api_key TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN fast_router_model TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN tier_t1_model TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN tier_t2_model TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN tier_t3_model TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_settings ADD COLUMN daily_budget_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE studio_settings ADD COLUMN worker_stall_timeout_sec INTEGER NOT NULL DEFAULT 900;
ALTER TABLE studio_settings ADD COLUMN evolution_mode TEXT NOT NULL DEFAULT 'approval_required';

-- 2. 项目调度会话：中断恢复上下文、已压缩边界与压缩轮次计数
ALTER TABLE project_dispatch_threads ADD COLUMN interrupted_turn_json TEXT;
ALTER TABLE project_dispatch_threads ADD COLUMN compacted_up_to_at INTEGER;
ALTER TABLE project_dispatch_threads ADD COLUMN compaction_count INTEGER NOT NULL DEFAULT 0;

-- 3. Orca Worker 任务：受阻原因、Git 基线、检查点、卡死看门狗、分级模型、确定性门禁、FinOps 与恢复模式
ALTER TABLE orca_worker_jobs ADD COLUMN blocked_reason TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN base_git_ref TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN checkpoint_path TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN last_progress_at INTEGER;
ALTER TABLE orca_worker_jobs ADD COLUMN stall_probed_at INTEGER;
ALTER TABLE orca_worker_jobs ADD COLUMN model_tier TEXT NOT NULL DEFAULT 't2';
ALTER TABLE orca_worker_jobs ADD COLUMN gate_status TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN gate_report_json TEXT;
ALTER TABLE orca_worker_jobs ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orca_worker_jobs ADD COLUMN cached_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orca_worker_jobs ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orca_worker_jobs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE orca_worker_jobs ADD COLUMN resume_mode TEXT;

-- 4. 能力包库：使用统计、命中胜率、生命周期状态与绑定脚本工具元数据
ALTER TABLE skills ADD COLUMN usage_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE skills ADD COLUMN success_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE skills ADD COLUMN failure_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE skills ADD COLUMN last_used_at INTEGER;
ALTER TABLE skills ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE skills ADD COLUMN tool_scripts_json TEXT NOT NULL DEFAULT '[]';

-- 5. 对话滚动保真压缩快照表
CREATE TABLE IF NOT EXISTS dispatch_compactions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq_no INTEGER NOT NULL,
  covered_message_count INTEGER NOT NULL DEFAULT 0,
  covered_from_at INTEGER,
  covered_to_at INTEGER,
  summary_md TEXT NOT NULL DEFAULT '',
  constraints_added_json TEXT NOT NULL DEFAULT '[]',
  open_items_json TEXT NOT NULL DEFAULT '[]',
  source_refs_json TEXT NOT NULL DEFAULT '[]',
  estimated_tokens_saved INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispatch_compactions_project_seq
  ON dispatch_compactions(project_id, seq_no DESC);

-- 6. 受控自进化提案表（约束 / 项目技能 / 通用技能 / 工作流 / 确定性脚本工具）
CREATE TABLE IF NOT EXISTS evolution_proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  source_job_id TEXT,
  trigger_kind TEXT NOT NULL,
  proposal_kind TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  rationale_md TEXT NOT NULL DEFAULT '',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  payload_json TEXT NOT NULL DEFAULT '{}',
  verification_status TEXT NOT NULL DEFAULT 'pending',
  verification_log TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  target_ref TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_evolution_proposals_project_status
  ON evolution_proposals(project_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_evolution_proposals_status_created
  ON evolution_proposals(status, created_at DESC);

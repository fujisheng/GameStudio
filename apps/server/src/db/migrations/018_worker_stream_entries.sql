-- GameStudio 升级迁移 018：Worker 实时对话流与工具调用事件持久化（支持跨刷新/重启回看与增量流式同步）

CREATE TABLE IF NOT EXISTS worker_stream_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL,
  assignment_id TEXT,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  kind TEXT NOT NULL CHECK (kind IN (
    'user_prompt',
    'assistant_message',
    'thinking',
    'tool_call',
    'progress_report',
    'system_event'
  )),
  subject TEXT NOT NULL DEFAULT 'message',
  body TEXT NOT NULL DEFAULT '',
  tool_call_id TEXT,
  tool_title TEXT,
  tool_kind TEXT,
  tool_status TEXT,
  tool_output_preview TEXT,
  delivery_status TEXT,
  trigger_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_worker_stream_ticket_seq
  ON worker_stream_entries(ticket_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_worker_stream_ticket_tool
  ON worker_stream_entries(ticket_id, tool_call_id)
  WHERE tool_call_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_worker_stream_ticket_trigger
  ON worker_stream_entries(ticket_id, trigger_id)
  WHERE trigger_id IS NOT NULL;

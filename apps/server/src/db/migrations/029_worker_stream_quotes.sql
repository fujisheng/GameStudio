-- GameStudio 升级迁移 029：Worker 实时对话流用户消息支持结构化引用持久化
ALTER TABLE worker_stream_entries ADD COLUMN quotes_json TEXT;

-- 合并冲突四段式智能消解 v2：记录冲突分类、升级交由制作人原因与多阶段/升档审计轨迹
ALTER TABLE scheduling_merge_queue ADD COLUMN conflict_classification TEXT;
ALTER TABLE scheduling_merge_queue ADD COLUMN escalation_reason TEXT;
ALTER TABLE scheduling_merge_queue ADD COLUMN resolution_audit_json TEXT NOT NULL DEFAULT '[]';

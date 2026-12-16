-- GameStudio 升级迁移 025：工单目标保真机制（制作人原话锚定、总控调度理解分离与保真审计元数据）

ALTER TABLE scheduling_tickets ADD COLUMN producer_verbatim TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN coordinator_summary TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN mandate_fidelity_json TEXT;

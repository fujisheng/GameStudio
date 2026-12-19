-- GameStudio 升级迁移 032：调度 Outbox 队列到期时间索引优化
-- 覆盖 EffectsQueue.drain() (WHERE due_at <= ? ORDER BY seq ASC) 与 scheduleNextWakeFromDb() (WHERE due_at > ?)
CREATE INDEX IF NOT EXISTS idx_scheduling_effects_due_at
  ON scheduling_effects(due_at ASC, seq ASC);

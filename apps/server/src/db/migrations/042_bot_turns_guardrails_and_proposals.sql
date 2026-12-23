-- Migration 042: Phase 2 — Bot turns replay & cost ledger, org member proposals (human approval),
-- guardrail event log, and bot_profiles consecutive_empty_turns / last_turn_at columns.
-- Purely additive; preserves all existing starter seeds and solo project defaults.

-- 1. Bot coordination turns (replay, cost attribution, idempotency, held reasons)
CREATE TABLE IF NOT EXISTS bot_turns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  trigger_kind TEXT NOT NULL
    CHECK (trigger_kind IN ('message', 'work_item', 'ticket_result', 'checkback', 'digest', 'manual', 'system')),
  trigger_message_id TEXT REFERENCES org_messages(id) ON DELETE SET NULL,
  trigger_delivery_id TEXT REFERENCES org_deliveries(id) ON DELETE SET NULL,
  trigger_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  trigger_ticket_id TEXT,
  thread_id TEXT REFERENCES org_threads(id) ON DELETE SET NULL,
  on_behalf_of_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  on_behalf_of_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  hop_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'held', 'failed', 'canceled', 'noop')),
  outcome TEXT NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending', 'acted', 'no_reply', 'held', 'failed', 'canceled', 'empty_turn')),
  held_reason TEXT,
  provider_id TEXT,
  model_id TEXT,
  model_effort TEXT,
  driver_name TEXT,
  read_scope_tier TEXT NOT NULL DEFAULT 'R0'
    CHECK (read_scope_tier IN ('R0', 'R1', 'R2')),
  input_snapshot_json TEXT NOT NULL DEFAULT '{}',
  context_refs_json TEXT NOT NULL DEFAULT '[]',
  actions_json TEXT NOT NULL DEFAULT '[]',
  output_text TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  ended_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_turns_idempotency
  ON bot_turns(project_id, member_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bot_turns_project_member
  ON bot_turns(project_id, member_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bot_turns_project_created
  ON bot_turns(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bot_turns_item
  ON bot_turns(project_id, trigger_item_id)
  WHERE trigger_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bot_turns_status
  ON bot_turns(project_id, status, created_at DESC);

-- 2. Member proposals (bots can only propose new members; human with manage_org approves/rejects)
CREATE TABLE IF NOT EXISTS org_member_proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  proposed_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  proposed_by_turn_id TEXT REFERENCES bot_turns(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'bot' CHECK (kind IN ('human', 'bot')),
  template_id_or_slug TEXT,
  archetype_id TEXT,
  display_name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  org_role TEXT NOT NULL DEFAULT 'member',
  purpose_md TEXT NOT NULL DEFAULT '',
  reports_to_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  read_scope_json TEXT NOT NULL DEFAULT '{}',
  permissions_json TEXT NOT NULL DEFAULT '{}',
  budget_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'canceled')),
  decision_note TEXT,
  decided_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  decided_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  decided_at INTEGER,
  created_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_member_proposals_project_status
  ON org_member_proposals(project_id, status, created_at DESC);

-- 3. Guardrail audit events (hop_limit, rate_limit, budget, ack_suppressed, confused_deputy, circuit_breaker, etc.)
CREATE TABLE IF NOT EXISTS org_guardrail_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  turn_id TEXT REFERENCES bot_turns(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES org_threads(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES org_messages(id) ON DELETE SET NULL,
  work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  guardrail_code TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  summary TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_guardrail_events_project
  ON org_guardrail_events(project_id, created_at DESC);

-- 4. Empty-turn streak tracking & last turn timestamp on bot_profiles
ALTER TABLE bot_profiles ADD COLUMN consecutive_empty_turns INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_profiles ADD COLUMN last_turn_at INTEGER;

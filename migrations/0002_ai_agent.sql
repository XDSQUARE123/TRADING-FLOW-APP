-- DepthFlow Cloudflare D1 AI Quant Agent Schema (0002_ai_agent.sql)
-- Strictly idempotent (IF NOT EXISTS on all tables and indexes) for safe repeat deployments.

CREATE TABLE IF NOT EXISTS user_ai_config (
  user_id TEXT PRIMARY KEY,
  gemini_api_key_enc TEXT,
  gemini_api_key_iv TEXT,
  model TEXT NOT NULL DEFAULT 'gemini-3.8-flash',
  enabled INTEGER NOT NULL DEFAULT 0,
  pre_trade_veto INTEGER NOT NULL DEFAULT 0,
  auto_optimize_interval INTEGER DEFAULT 10,
  hourly_call_limit INTEGER DEFAULT 0,
  auto_diagnose_losses INTEGER DEFAULT 1,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_agent_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  symbol TEXT,
  decision TEXT,
  summary TEXT,
  payload_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_logs_user_created
  ON ai_agent_logs(user_id, created_at DESC);

-- DepthFlow Cloudflare D1 Two-Brain AI Memory & Online Learning State (0003_ai_memory_and_brain.sql)
-- Strictly idempotent (IF NOT EXISTS on all tables and indexes) for safe repeat deployments.

CREATE TABLE IF NOT EXISTS ai_learned_lessons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_trade_id TEXT,
  symbol TEXT,
  market_mode TEXT,
  category TEXT,
  lesson_text TEXT NOT NULL,
  root_cause TEXT,
  confidence REAL NOT NULL DEFAULT 0.6,
  times_validated INTEGER NOT NULL DEFAULT 1,
  pinned INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_learned_lessons_user_active
  ON ai_learned_lessons(user_id, active, pinned DESC, confidence DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_brain_state (
  user_id TEXT PRIMARY KEY,
  weights_json TEXT NOT NULL,
  total_trades_learned INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

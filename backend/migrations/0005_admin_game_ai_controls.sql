-- Main Admin controlled, transparent AI difficulty settings.
CREATE TABLE IF NOT EXISTS game_ai_settings (
  id TEXT PRIMARY KEY NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL','GAME','PLAYER')),
  scope_key TEXT NOT NULL,
  difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(scope_type, scope_key)
);

CREATE TABLE IF NOT EXISTS game_ai_settings_audit (
  id TEXT PRIMARY KEY NOT NULL,
  scope_type TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  changed_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_game_ai_audit_created
  ON game_ai_settings_audit(created_at DESC);
CREATE TRIGGER IF NOT EXISTS prevent_game_ai_audit_update
BEFORE UPDATE ON game_ai_settings_audit
BEGIN SELECT RAISE(ABORT, 'GAME_AI_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS prevent_game_ai_audit_delete
BEFORE DELETE ON game_ai_settings_audit
BEGIN SELECT RAISE(ABORT, 'GAME_AI_AUDIT_IMMUTABLE'); END;

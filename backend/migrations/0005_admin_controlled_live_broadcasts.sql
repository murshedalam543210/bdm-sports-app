-- Main Admin reviewed and published official live broadcast directory.
CREATE TABLE IF NOT EXISTS live_broadcasts (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  category TEXT NOT NULL CHECK (category IN ('CRICKET','FOOTBALL','OTHER')),
  source_name TEXT NOT NULL CHECK (length(source_name) BETWEEN 2 AND 120),
  source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 12 AND 2048),
  notes TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_status IN ('PENDING','VERIFIED','REJECTED')),
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0,1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (is_published = 0 OR review_status = 'VERIFIED')
);
CREATE INDEX IF NOT EXISTS idx_live_broadcast_public ON live_broadcasts(is_published, is_active, review_status, category);
CREATE TABLE IF NOT EXISTS live_broadcast_audit (
  id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('CREATED','REVIEWED','PUBLISHED','UNPUBLISHED','ENABLED','DISABLED','UPDATED')),
  actor_uid TEXT NOT NULL,
  before_state TEXT,
  after_state TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_live_broadcast_audit ON live_broadcast_audit(broadcast_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS live_broadcast_audit_no_update
BEFORE UPDATE ON live_broadcast_audit BEGIN SELECT RAISE(ABORT, 'LIVE_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS live_broadcast_audit_no_delete
BEFORE DELETE ON live_broadcast_audit BEGIN SELECT RAISE(ABORT, 'LIVE_AUDIT_IMMUTABLE'); END;

-- Main Admin-managed sponsor campaigns. Media is referenced by HTTPS URL;
-- the asset host/storage bucket is configured separately (no secrets in APK).
CREATE TABLE IF NOT EXISTS sponsor_campaigns (
  id TEXT PRIMARY KEY NOT NULL,
  company_name TEXT NOT NULL CHECK(length(company_name) BETWEEN 2 AND 120),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 2 AND 120),
  ad_type TEXT NOT NULL CHECK(ad_type IN ('IMAGE','VIDEO')),
  body TEXT NOT NULL DEFAULT '' CHECK(length(body) <= 1000),
  media_url TEXT NOT NULL CHECK(length(media_url) BETWEEN 12 AND 2048),
  click_url TEXT NOT NULL DEFAULT '' CHECK(length(click_url) <= 2048),
  image_duration_seconds INTEGER,
  games_json TEXT NOT NULL,
  placements_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)),
  starts_at TEXT,
  ends_at TEXT,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK((ad_type='IMAGE' AND image_duration_seconds IN (16,30)) OR (ad_type='VIDEO' AND image_duration_seconds IS NULL)),
  CHECK(ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_sponsor_campaigns_active ON sponsor_campaigns(is_active, starts_at, ends_at);
CREATE TABLE IF NOT EXISTS sponsor_campaign_audit (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('CREATED','UPDATED','ENABLED','DISABLED')),
  actor_uid TEXT NOT NULL,
  before_state TEXT,
  after_state TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sponsor_campaign_audit ON sponsor_campaign_audit(campaign_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS sponsor_campaign_audit_no_update
BEFORE UPDATE ON sponsor_campaign_audit BEGIN SELECT RAISE(ABORT,'SPONSOR_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS sponsor_campaign_audit_no_delete
BEFORE DELETE ON sponsor_campaign_audit BEGIN SELECT RAISE(ABORT,'SPONSOR_AUDIT_IMMUTABLE'); END;

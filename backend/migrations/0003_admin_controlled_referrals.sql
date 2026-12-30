-- Admin-controlled player referrals and admin-funded referral bonuses.
-- Referral rewards are funded from the Main Admin wallet, never minted.
DROP TRIGGER IF EXISTS wallet_transfer_validate;
DROP TRIGGER IF EXISTS wallet_transfer_apply;

ALTER TABLE wallet_transactions RENAME TO wallet_transactions_v1;

CREATE TABLE wallet_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('ADMIN_TRANSFER', 'REFERRAL_BONUS')),
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (from_user_id <> to_user_id),
  CHECK (created_by = from_user_id)
);

INSERT INTO wallet_transactions (id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at)
SELECT id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at
FROM wallet_transactions_v1;
DROP TABLE wallet_transactions_v1;

CREATE INDEX IF NOT EXISTS idx_wallet_tx_from ON wallet_transactions(from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_to ON wallet_transactions(to_user_id, created_at DESC);

CREATE TRIGGER wallet_transfer_validate
BEFORE INSERT ON wallet_transactions
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.from_user_id AND balance >= NEW.amount)
    THEN RAISE(ABORT, 'INSUFFICIENT_FUNDS')
  END;
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.to_user_id)
    THEN RAISE(ABORT, 'RECIPIENT_WALLET_MISSING')
  END;
END;

CREATE TRIGGER wallet_transfer_apply
AFTER INSERT ON wallet_transactions
BEGIN
  UPDATE wallets SET balance = balance - NEW.amount WHERE user_id = NEW.from_user_id;
  UPDATE wallets SET balance = balance + NEW.amount WHERE user_id = NEW.to_user_id;
END;

CREATE TABLE IF NOT EXISTS referral_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  player_referral_enabled INTEGER NOT NULL DEFAULT 0 CHECK (player_referral_enabled IN (0,1)),
  bonus_enabled INTEGER NOT NULL DEFAULT 0 CHECK (bonus_enabled IN (0,1)),
  bonus_amount INTEGER NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0 AND bonus_amount <= 1000000),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO referral_settings (id, player_referral_enabled, bonus_enabled, bonus_amount, updated_by, updated_at)
VALUES (1, 0, 0, 0, 'system', CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS referral_profiles (
  user_id TEXT PRIMARY KEY NOT NULL,
  referral_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
  id TEXT PRIMARY KEY NOT NULL,
  referrer_uid TEXT NOT NULL,
  referred_uid TEXT NOT NULL UNIQUE,
  referral_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status = 'SUCCESS'),
  bonus_amount INTEGER NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
  bonus_transaction_id TEXT,
  created_at TEXT NOT NULL,
  CHECK (referrer_uid <> referred_uid)
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_uid, created_at DESC);

CREATE TRIGGER IF NOT EXISTS referral_settings_admin_only_insert
BEFORE INSERT ON referral_settings
WHEN NEW.updated_by <> (SELECT user_id FROM wallets WHERE user_id = NEW.updated_by LIMIT 1)
BEGIN SELECT RAISE(ABORT, 'INVALID_SETTINGS_ACTOR'); END;

-- Audited, Main-Admin-only wallet credits. These credits are created by the
-- Main Admin and are intentionally separate from player-funded transfers.
CREATE TABLE IF NOT EXISTS admin_wallet_credits (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  admin_uid TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (created_by = admin_uid)
);

CREATE INDEX IF NOT EXISTS idx_admin_wallet_credits_admin
  ON admin_wallet_credits(admin_uid, created_at DESC);

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_validate
BEFORE INSERT ON admin_wallet_credits
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM wallets WHERE user_id = NEW.admin_uid
    ) THEN RAISE(ABORT, 'ADMIN_WALLET_MISSING')
  END;
  SELECT CASE
    WHEN (SELECT balance FROM wallets WHERE user_id = NEW.admin_uid) > 9007199254740991 - NEW.amount
    THEN RAISE(ABORT, 'ADMIN_WALLET_BALANCE_LIMIT')
  END;
END;

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_apply
AFTER INSERT ON admin_wallet_credits
BEGIN
  UPDATE wallets
  SET balance = balance + NEW.amount
  WHERE user_id = NEW.admin_uid;
END;

CREATE TRIGGER IF NOT EXISTS prevent_admin_wallet_credit_update
BEFORE UPDATE ON admin_wallet_credits
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_CREDIT_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS prevent_admin_wallet_credit_delete
BEFORE DELETE ON admin_wallet_credits
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_CREDIT_IMMUTABLE');
END;

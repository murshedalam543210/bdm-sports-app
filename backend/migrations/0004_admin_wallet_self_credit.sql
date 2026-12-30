-- Auditable, idempotent Main Admin self-wallet credits.
CREATE TABLE IF NOT EXISTS admin_wallet_credits (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  admin_uid TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (created_by = admin_uid)
);

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_validate
BEFORE INSERT ON admin_wallet_credits
BEGIN
  SELECT CASE
    WHEN NEW.admin_uid <> NEW.created_by
    THEN RAISE(ABORT, 'ADMIN_WALLET_CREDIT_FORBIDDEN')
  END;
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.admin_uid)
    THEN RAISE(ABORT, 'ADMIN_WALLET_MISSING')
  END;
END;

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_apply
AFTER INSERT ON admin_wallet_credits
BEGIN
  UPDATE wallets SET balance = balance + NEW.amount WHERE user_id = NEW.admin_uid;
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

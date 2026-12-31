-- Durable audit ledger for Main Admin self-wallet credits.
-- Each accepted row credits the Main Admin wallet exactly once via its unique idempotency key.
CREATE TABLE IF NOT EXISTS admin_wallet_credits (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  admin_uid TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer' AND amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (created_by = admin_uid),
  CHECK (created_by = admin_uid)
);

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_validate
BEFORE INSERT ON admin_wallet_credits
BEGIN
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

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_immutable_update
BEFORE UPDATE ON admin_wallet_credits
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_CREDIT_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS admin_wallet_credit_immutable_delete
BEFORE DELETE ON admin_wallet_credits
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_CREDIT_IMMUTABLE');
END;

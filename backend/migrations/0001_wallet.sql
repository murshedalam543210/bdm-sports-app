CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type = 'ADMIN_TRANSFER'),
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (from_user_id <> to_user_id),
  CHECK (created_by = from_user_id)
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_from ON wallet_transactions(from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_to ON wallet_transactions(to_user_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS wallet_transfer_validate
BEFORE INSERT ON wallet_transactions
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM wallets
      WHERE user_id = NEW.from_user_id AND balance >= NEW.amount
    ) THEN RAISE(ABORT, 'INSUFFICIENT_FUNDS')
  END;
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.to_user_id)
    THEN RAISE(ABORT, 'RECIPIENT_WALLET_MISSING')
  END;
END;

CREATE TRIGGER IF NOT EXISTS wallet_transfer_apply
AFTER INSERT ON wallet_transactions
BEGIN
  UPDATE wallets SET balance = balance - NEW.amount WHERE user_id = NEW.from_user_id;
  UPDATE wallets SET balance = balance + NEW.amount WHERE user_id = NEW.to_user_id;
END;

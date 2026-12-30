CREATE TABLE IF NOT EXISTS admin_wallet_initializations (
  admin_uid TEXT PRIMARY KEY NOT NULL,
  initialization_id TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  applied_at TEXT,
  CHECK (created_by = admin_uid)
);

CREATE TRIGGER IF NOT EXISTS prevent_admin_wallet_initialization_update
BEFORE UPDATE ON admin_wallet_initializations
WHEN OLD.applied_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_INITIALIZATION_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS prevent_admin_wallet_initialization_delete
BEFORE DELETE ON admin_wallet_initializations
BEGIN
  SELECT RAISE(ABORT, 'ADMIN_WALLET_INITIALIZATION_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS admin_wallet_initialization_requires_zero_balance
BEFORE INSERT ON admin_wallet_initializations
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.admin_uid AND balance = 0)
    THEN RAISE(ABORT, 'ADMIN_WALLET_MUST_START_AT_ZERO')
  END;
END;

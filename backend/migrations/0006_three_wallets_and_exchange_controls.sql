-- Three separate virtual-coin wallets with server-enforced controls.
-- Existing single-wallet balances are preserved as GOLDEN balances.
CREATE TABLE IF NOT EXISTS player_coin_wallets (
  user_id TEXT NOT NULL,
  wallet_type TEXT NOT NULL CHECK (wallet_type IN ('GOLDEN','GIFT','REFERRAL')),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  PRIMARY KEY (user_id, wallet_type)
);

INSERT OR IGNORE INTO player_coin_wallets (user_id, wallet_type, balance)
SELECT user_id, 'GOLDEN', balance FROM wallets;

CREATE TABLE IF NOT EXISTS wallet_controls (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  golden_enabled INTEGER NOT NULL DEFAULT 1 CHECK (golden_enabled IN (0,1)),
  gift_enabled INTEGER NOT NULL DEFAULT 0 CHECK (gift_enabled IN (0,1)),
  referral_enabled INTEGER NOT NULL DEFAULT 0 CHECK (referral_enabled IN (0,1)),
  gift_game_enabled INTEGER NOT NULL DEFAULT 0 CHECK (gift_game_enabled IN (0,1)),
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO wallet_controls (id, golden_enabled, gift_enabled, referral_enabled, gift_game_enabled)
VALUES (1, 1, 0, 0, 0);

CREATE TABLE IF NOT EXISTS wallet_exchange_settings (
  source_wallet_type TEXT PRIMARY KEY CHECK (source_wallet_type IN ('GIFT','REFERRAL')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  source_amount INTEGER NOT NULL DEFAULT 1 CHECK (source_amount > 0),
  target_wallet_type TEXT NOT NULL DEFAULT 'GOLDEN' CHECK (target_wallet_type IN ('GOLDEN','GIFT')),
  target_amount INTEGER NOT NULL DEFAULT 1 CHECK (target_amount > 0),
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO wallet_exchange_settings (source_wallet_type, enabled, source_amount, target_wallet_type, target_amount)
VALUES ('GIFT', 0, 1, 'GOLDEN', 1), ('REFERRAL', 0, 1, 'GOLDEN', 1);

CREATE TABLE IF NOT EXISTS coin_wallet_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('ADMIN_TRANSFER','REFERRAL_BONUS','EXCHANGE_DEPOSIT','EXCHANGE_PAYOUT','GAME_STAKE','GAME_WIN','ADMIN_CREDIT')),
  from_user_id TEXT,
  from_wallet_type TEXT CHECK (from_wallet_type IN ('GOLDEN','GIFT','REFERRAL')),
  to_user_id TEXT,
  to_wallet_type TEXT CHECK (to_wallet_type IN ('GOLDEN','GIFT','REFERRAL')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK ((from_user_id IS NULL) = (from_wallet_type IS NULL)),
  CHECK ((to_user_id IS NULL) = (to_wallet_type IS NULL)),
  CHECK (from_user_id IS NOT NULL OR to_user_id IS NOT NULL),
  CHECK (from_user_id IS NULL OR to_user_id IS NULL OR from_user_id <> to_user_id)
);
CREATE INDEX IF NOT EXISTS idx_coin_tx_from ON coin_wallet_transactions(from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_tx_to ON coin_wallet_transactions(to_user_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS coin_wallet_transaction_validate
BEFORE INSERT ON coin_wallet_transactions
BEGIN
  SELECT CASE WHEN NEW.amount > 9007199254740991 THEN RAISE(ABORT, 'COIN_AMOUNT_OUT_OF_RANGE') END;
  SELECT CASE
    WHEN NEW.from_wallet_type = 'GOLDEN' AND (SELECT golden_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'GOLDEN_WALLET_DISABLED')
    WHEN NEW.from_wallet_type = 'GIFT' AND (SELECT gift_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'GIFT_WALLET_DISABLED')
    WHEN NEW.from_wallet_type = 'REFERRAL' AND (SELECT referral_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'REFERRAL_WALLET_DISABLED')
  END;
  SELECT CASE
    WHEN NEW.to_wallet_type = 'GOLDEN' AND (SELECT golden_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'GOLDEN_WALLET_DISABLED')
    WHEN NEW.to_wallet_type = 'GIFT' AND (SELECT gift_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'GIFT_WALLET_DISABLED')
    WHEN NEW.to_wallet_type = 'REFERRAL' AND (SELECT referral_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'REFERRAL_WALLET_DISABLED')
  END;
  SELECT CASE
    WHEN NEW.type IN ('GAME_STAKE','GAME_WIN') AND (NEW.from_wallet_type = 'REFERRAL' OR NEW.to_wallet_type = 'REFERRAL')
    THEN RAISE(ABORT, 'REFERRAL_COINS_NOT_PLAYABLE')
  END;
  SELECT CASE
    WHEN NEW.type IN ('GAME_STAKE','GAME_WIN') AND
      (NEW.from_wallet_type = 'GIFT' OR NEW.to_wallet_type = 'GIFT') AND
      (SELECT gift_game_enabled FROM wallet_controls WHERE id = 1) <> 1
    THEN RAISE(ABORT, 'GIFT_GAME_USE_DISABLED')
  END;
  SELECT CASE
    WHEN NEW.from_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM player_coin_wallets
      WHERE user_id = NEW.from_user_id AND wallet_type = NEW.from_wallet_type AND balance >= NEW.amount
    ) THEN RAISE(ABORT, 'INSUFFICIENT_FUNDS')
  END;
  SELECT CASE
    WHEN NEW.to_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM player_coin_wallets
      WHERE user_id = NEW.to_user_id AND wallet_type = NEW.to_wallet_type
    ) THEN RAISE(ABORT, 'RECIPIENT_WALLET_MISSING')
  END;
END;

CREATE TRIGGER IF NOT EXISTS coin_wallet_transaction_apply
AFTER INSERT ON coin_wallet_transactions
BEGIN
  UPDATE player_coin_wallets
  SET balance = balance - NEW.amount
  WHERE user_id = NEW.from_user_id AND wallet_type = NEW.from_wallet_type
    AND NEW.from_user_id IS NOT NULL;
  UPDATE player_coin_wallets
  SET balance = balance + NEW.amount
  WHERE user_id = NEW.to_user_id AND wallet_type = NEW.to_wallet_type
    AND NEW.to_user_id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS prevent_coin_wallet_transaction_update
BEFORE UPDATE ON coin_wallet_transactions
BEGIN
  SELECT RAISE(ABORT, 'COIN_WALLET_TRANSACTION_IMMUTABLE');
END;
CREATE TRIGGER IF NOT EXISTS prevent_coin_wallet_transaction_delete
BEFORE DELETE ON coin_wallet_transactions
BEGIN
  SELECT RAISE(ABORT, 'COIN_WALLET_TRANSACTION_IMMUTABLE');
END;

CREATE TABLE IF NOT EXISTS wallet_exchange_requests (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  source_wallet_type TEXT NOT NULL CHECK (source_wallet_type IN ('GIFT','REFERRAL')),
  source_amount INTEGER NOT NULL CHECK (source_amount > 0),
  target_wallet_type TEXT NOT NULL CHECK (target_wallet_type IN ('GOLDEN','GIFT')),
  target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  deposit_transaction_id TEXT NOT NULL UNIQUE,
  payout_transaction_id TEXT UNIQUE,
  reviewed_by TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wallet_exchange_requests_user ON wallet_exchange_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_exchange_requests_status ON wallet_exchange_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS wallet_control_audit (
  id TEXT PRIMARY KEY NOT NULL,
  actor_uid TEXT NOT NULL,
  action TEXT NOT NULL,
  before_state TEXT NOT NULL,
  after_state TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Keep legacy Main Admin self-credit actions reflected in the new GOLDEN ledger.
CREATE TRIGGER IF NOT EXISTS mirror_admin_wallet_credit_to_golden
AFTER INSERT ON admin_wallet_credits
BEGIN
  INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance)
  VALUES (NEW.admin_uid,'GOLDEN',0);
  UPDATE player_coin_wallets SET balance=balance+NEW.amount
  WHERE user_id=NEW.admin_uid AND wallet_type='GOLDEN';
END;

-- Exchange payout/refund rows can only be inserted once for a still-pending request.
-- The trigger performs the state transition in the same D1 transaction as the coin transfer.
CREATE TRIGGER IF NOT EXISTS validate_exchange_payout_request
BEFORE INSERT ON coin_wallet_transactions
WHEN NEW.type='EXCHANGE_PAYOUT'
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM wallet_exchange_requests r
      WHERE r.status='PENDING'
        AND ((NEW.idempotency_key='exchange_payout_'||r.id
          AND NEW.from_user_id=(SELECT user_id FROM wallets WHERE user_id=NEW.from_user_id)
          AND NEW.from_user_id IS NOT NULL
          AND NEW.from_wallet_type=r.target_wallet_type
          AND NEW.to_user_id=r.user_id
          AND NEW.to_wallet_type=r.target_wallet_type
          AND NEW.amount=r.target_amount)
        OR (NEW.idempotency_key='exchange_refund_'||r.id
          AND NEW.from_wallet_type=r.source_wallet_type
          AND NEW.to_user_id=r.user_id
          AND NEW.to_wallet_type=r.source_wallet_type
          AND NEW.amount=r.source_amount))
    ) THEN RAISE(ABORT,'EXCHANGE_REQUEST_NOT_PENDING_OR_MISMATCHED')
  END;
END;

CREATE TRIGGER IF NOT EXISTS apply_exchange_payout_request
AFTER INSERT ON coin_wallet_transactions
WHEN NEW.type='EXCHANGE_PAYOUT'
BEGIN
  UPDATE wallet_exchange_requests
  SET status=CASE WHEN NEW.idempotency_key LIKE 'exchange_payout_%' THEN 'APPROVED' ELSE 'REJECTED' END,
      payout_transaction_id=NEW.id,
      reviewed_by=NEW.created_by,
      reviewed_at=NEW.created_at
  WHERE id=substr(NEW.idempotency_key, instr(NEW.idempotency_key,'exchange_')+16)
    AND status='PENDING';
END;

-- Bridge the existing admin-transfer/referral ledger into the new typed GOLDEN wallet.
-- The old wallet_transactions triggers continue to enforce Main Admin funding.
CREATE TRIGGER IF NOT EXISTS mirror_legacy_wallet_transfer_to_golden
AFTER INSERT ON wallet_transactions
BEGIN
  INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance)
  VALUES (NEW.from_user_id,'GOLDEN',0);
  INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance)
  VALUES (NEW.to_user_id,'GOLDEN',0);
  UPDATE player_coin_wallets SET balance=balance-NEW.amount
  WHERE user_id=NEW.from_user_id AND wallet_type='GOLDEN';
  UPDATE player_coin_wallets SET balance=balance+NEW.amount
  WHERE user_id=NEW.to_user_id AND wallet_type='GOLDEN';
END;

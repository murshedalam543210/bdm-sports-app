-- Server-authoritative 777 reel rounds; wallet changes are applied by immutable DB trigger.
CREATE TABLE IF NOT EXISTS game_777_rounds (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK (typeof(stake)='integer' AND stake BETWEEN 10 AND 1000),
  reels_json TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('JACKPOT_777','TRIPLE','PAIR','MISS')),
  payout INTEGER NOT NULL CHECK (typeof(payout)='integer' AND payout >= 0 AND payout <= stake * 12),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_game_777_user ON game_777_rounds(user_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS game_777_validate
BEFORE INSERT ON game_777_rounds
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id=NEW.user_id AND balance >= NEW.stake)
    THEN RAISE(ABORT,'INSUFFICIENT_FUNDS') END;
END;
CREATE TRIGGER IF NOT EXISTS game_777_apply
AFTER INSERT ON game_777_rounds
BEGIN
  UPDATE wallets SET balance=balance-NEW.stake+NEW.payout WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS game_777_immutable_update
BEFORE UPDATE ON game_777_rounds BEGIN SELECT RAISE(ABORT,'GAME_ROUND_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS game_777_immutable_delete
BEFORE DELETE ON game_777_rounds BEGIN SELECT RAISE(ABORT,'GAME_ROUND_IMMUTABLE'); END;

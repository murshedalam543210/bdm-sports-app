-- Server-authoritative Bingo Dice rounds. A round and its wallet debit/credit are atomic.
CREATE TABLE IF NOT EXISTS game_rounds (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  game_key TEXT NOT NULL CHECK (game_key = 'BINGO_DICE'),
  stake INTEGER NOT NULL CHECK (typeof(stake) = 'integer' AND stake BETWEEN 10 AND 1000),
  dice_json TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('TRIPLE', 'PAIR', 'MISS')),
  payout INTEGER NOT NULL CHECK (typeof(payout) = 'integer' AND payout >= 0 AND payout <= stake * 6),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_game_rounds_user ON game_rounds(user_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS game_round_validate
BEFORE INSERT ON game_rounds
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = NEW.user_id AND balance >= NEW.stake)
    THEN RAISE(ABORT, 'INSUFFICIENT_FUNDS')
  END;
END;
CREATE TRIGGER IF NOT EXISTS game_round_apply
AFTER INSERT ON game_rounds
BEGIN
  UPDATE wallets SET balance = balance - NEW.stake + NEW.payout WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS game_round_immutable_update
BEFORE UPDATE ON game_rounds
BEGIN
  SELECT RAISE(ABORT, 'GAME_ROUND_IMMUTABLE');
END;
CREATE TRIGGER IF NOT EXISTS game_round_immutable_delete
BEFORE DELETE ON game_rounds
BEGIN
  SELECT RAISE(ABORT, 'GAME_ROUND_IMMUTABLE');
END;

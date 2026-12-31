#!/usr/bin/env python3
"""Apply all D1 migrations to SQLite and verify wallet ledger invariants."""
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")
for migration in sorted(MIGRATIONS.glob("*.sql")):
    db.executescript(migration.read_text(encoding="utf-8"))

# Referral rewards are disabled until Main Admin explicitly enables them.
settings = db.execute(
    "SELECT player_referral_enabled, bonus_enabled, bonus_amount "
    "FROM referral_settings WHERE id = 1"
).fetchone()
assert settings == (0, 0, 0), settings

db.executemany(
    "INSERT INTO wallets (user_id, balance) VALUES (?, ?)",
    [("main-admin", 0), ("player-1", 0)],
)

# Main Admin self-credit must create an immutable audit row and credit once.
db.execute(
    "INSERT INTO admin_wallet_credits "
    "(id, idempotency_key, admin_uid, amount, created_by, created_at) "
    "VALUES (?, ?, ?, ?, ?, ?)",
    ("credit-1", "credit-key-0001", "main-admin", 500, "main-admin", "2026-12-31T00:00:00Z"),
)
assert db.execute(
    "SELECT balance FROM wallets WHERE user_id = 'main-admin'"
).fetchone()[0] == 500
try:
    db.execute(
        "INSERT INTO admin_wallet_credits "
        "(id, idempotency_key, admin_uid, amount, created_by, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        ("credit-2", "credit-key-0001", "main-admin", 500, "main-admin", "2026-12-31T00:01:00Z"),
    )
    raise AssertionError("Duplicate idempotency key was accepted")
except sqlite3.IntegrityError:
    pass

# Admin-to-player transfer debits the admin and credits only the target player.
db.execute(
    "INSERT INTO wallet_transactions "
    "(id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at) "
    "VALUES (?, ?, 'ADMIN_TRANSFER', ?, ?, ?, ?, ?)",
    ("tx-1", "transfer-key-01", "main-admin", "player-1", 125, "main-admin", "2026-12-31T00:02:00Z"),
)
assert db.execute("SELECT balance FROM wallets WHERE user_id='main-admin'").fetchone()[0] == 375
assert db.execute("SELECT balance FROM wallets WHERE user_id='player-1'").fetchone()[0] == 125

try:
    db.execute(
        "INSERT INTO wallet_transactions "
        "(id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at) "
        "VALUES (?, ?, 'ADMIN_TRANSFER', ?, ?, ?, ?, ?)",
        ("tx-2", "transfer-key-02", "main-admin", "player-1", 999, "main-admin", "2026-12-31T00:03:00Z"),
    )
    raise AssertionError("Overdraft transfer was accepted")
except sqlite3.IntegrityError as error:
    assert "INSUFFICIENT_FUNDS" in str(error), error

try:
    db.execute("DELETE FROM admin_wallet_credits WHERE id='credit-1'")
    raise AssertionError("Audit row deletion was accepted")
except sqlite3.IntegrityError as error:
    assert "ADMIN_WALLET_CREDIT_IMMUTABLE" in str(error), error

assert db.execute("SELECT COUNT(*) FROM admin_wallet_credits").fetchone()[0] == 1
print("Wallet migration smoke tests passed: admin credit, idempotency, audit immutability, transfer, overdraft, referral defaults.")

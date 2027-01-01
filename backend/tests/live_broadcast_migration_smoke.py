import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
for name in [
    "0001_wallet.sql",
    "0002_admin_wallet_initialization.sql",
    "0003_admin_controlled_referrals.sql",
    "0004_admin_wallet_credit_ledger.sql",
    "0005_admin_controlled_live_broadcasts.sql",
    "0006_bingo_dice_game.sql",
    "0007_777_reels_game.sql",
]:
    db.executescript((ROOT / "migrations" / name).read_text())

db.execute("INSERT INTO wallets(user_id,balance) VALUES('admin',1000)")
db.execute("INSERT INTO wallets(user_id,balance) VALUES('player',0)")
db.execute("""INSERT INTO live_broadcasts
(id,title,category,source_name,source_url,notes,review_status,is_published,is_active,created_by,updated_by,created_at,updated_at)
VALUES('b1','Cricket Test','CRICKET','Official TV','https://official.example/live','', 'PENDING',0,1,'admin','admin','now','now')""")
# Pending entries are not player-visible.
assert db.execute("SELECT COUNT(*) FROM live_broadcasts WHERE review_status='VERIFIED' AND is_published=1 AND is_active=1").fetchone()[0] == 0
# Publishing cannot bypass the verified-source state.
try:
    db.execute("UPDATE live_broadcasts SET is_published=1 WHERE id='b1'")
    raise AssertionError("Unverified broadcast was publishable")
except sqlite3.IntegrityError:
    pass
db.execute("UPDATE live_broadcasts SET review_status='VERIFIED' WHERE id='b1'")
db.execute("UPDATE live_broadcasts SET is_published=1 WHERE id='b1'")
assert db.execute("SELECT COUNT(*) FROM live_broadcasts WHERE review_status='VERIFIED' AND is_published=1 AND is_active=1").fetchone()[0] == 1
# Hide and disable immediately remove the item from the player list.
db.execute("UPDATE live_broadcasts SET is_published=0 WHERE id='b1'")
assert db.execute("SELECT COUNT(*) FROM live_broadcasts WHERE review_status='VERIFIED' AND is_published=1 AND is_active=1").fetchone()[0] == 0
db.execute("UPDATE live_broadcasts SET is_published=1,is_active=0 WHERE id='b1'")
assert db.execute("SELECT COUNT(*) FROM live_broadcasts WHERE review_status='VERIFIED' AND is_published=1 AND is_active=1").fetchone()[0] == 0
# Audit records are immutable.
db.execute("""INSERT INTO live_broadcast_audit(id,broadcast_id,action,actor_uid,before_state,after_state,created_at)
VALUES('a1','b1','PUBLISHED','admin',NULL,'{}','now')""")
for sql in ["UPDATE live_broadcast_audit SET action='UPDATED' WHERE id='a1'", "DELETE FROM live_broadcast_audit WHERE id='a1'"]:
    try:
        db.execute(sql)
        raise AssertionError("Audit mutation unexpectedly succeeded")
    except sqlite3.IntegrityError:
        pass
# Main Admin credit ledger migration is also present and functional.
db.execute("""INSERT INTO admin_wallet_credits(id,idempotency_key,admin_uid,amount,created_by,created_at)
VALUES('c1','admin-credit-001','admin',25,'admin','now')""")
assert db.execute("SELECT balance FROM wallets WHERE user_id='admin'").fetchone()[0] == 1025

# Bingo Dice: server-recorded outcomes apply the stake and payout exactly once.
db.execute("INSERT INTO wallets(user_id,balance) VALUES('bingo-player',100)")
db.execute("""INSERT INTO game_rounds
(id,idempotency_key,user_id,game_key,stake,dice_json,outcome,payout,created_at)
VALUES('g1','bingo-idem-0001','bingo-player','BINGO_DICE',10,'[4,4,4]','TRIPLE',60,'now')""")
assert db.execute("SELECT balance FROM wallets WHERE user_id='bingo-player'").fetchone()[0] == 150
# A duplicate idempotency key cannot create a second round or pay twice.
try:
    db.execute("""INSERT INTO game_rounds
    (id,idempotency_key,user_id,game_key,stake,dice_json,outcome,payout,created_at)
    VALUES('g2','bingo-idem-0001','bingo-player','BINGO_DICE',10,'[4,4,4]','TRIPLE',60,'now')""")
    raise AssertionError("Duplicate game request was accepted")
except sqlite3.IntegrityError:
    pass
assert db.execute("SELECT COUNT(*) FROM game_rounds WHERE user_id='bingo-player'").fetchone()[0] == 1
assert db.execute("SELECT balance FROM wallets WHERE user_id='bingo-player'").fetchone()[0] == 150
# Insufficient funds cannot create a round or debit the wallet.
db.execute("INSERT INTO wallets(user_id,balance) VALUES('low-player',5)")
try:
    db.execute("""INSERT INTO game_rounds
    (id,idempotency_key,user_id,game_key,stake,dice_json,outcome,payout,created_at)
    VALUES('g3','bingo-idem-0002','low-player','BINGO_DICE',10,'[1,2,3]','MISS',0,'now')""")
    raise AssertionError("Insufficient-funds game round was accepted")
except sqlite3.IntegrityError as error:
    assert "INSUFFICIENT_FUNDS" in str(error)
assert db.execute("SELECT balance FROM wallets WHERE user_id='low-player'").fetchone()[0] == 5
assert db.execute("SELECT COUNT(*) FROM game_rounds WHERE user_id='low-player'").fetchone()[0] == 0
# Historical outcomes cannot be rewritten or deleted.
for sql in ["UPDATE game_rounds SET payout=0 WHERE id='g1'", "DELETE FROM game_rounds WHERE id='g1'"]:
    try:
        db.execute(sql)
        raise AssertionError("Game history mutation unexpectedly succeeded")
    except sqlite3.IntegrityError:
        pass

# 777 reels: gross payout includes the returned stake and is applied exactly once.
db.execute("""INSERT INTO game_777_rounds
(id,idempotency_key,user_id,stake,reels_json,outcome,payout,created_at)
VALUES('r1','reels-idem-0001','bingo-player',10,'[7,7,7]','JACKPOT_777',120,'now')""")
assert db.execute("SELECT balance FROM wallets WHERE user_id='bingo-player'").fetchone()[0] == 260
try:
    db.execute("""INSERT INTO game_777_rounds
    (id,idempotency_key,user_id,stake,reels_json,outcome,payout,created_at)
    VALUES('r2','reels-idem-0001','bingo-player',10,'[7,7,7]','JACKPOT_777',120,'now')""")
    raise AssertionError("Duplicate 777 request was accepted")
except sqlite3.IntegrityError:
    pass
assert db.execute("SELECT balance FROM wallets WHERE user_id='bingo-player'").fetchone()[0] == 260
try:
    db.execute("""INSERT INTO game_777_rounds
    (id,idempotency_key,user_id,stake,reels_json,outcome,payout,created_at)
    VALUES('r3','reels-idem-0002','low-player',10,'[1,2,3]','MISS',0,'now')""")
    raise AssertionError("Insufficient-funds 777 round was accepted")
except sqlite3.IntegrityError as error:
    assert "INSUFFICIENT_FUNDS" in str(error)
assert db.execute("SELECT balance FROM wallets WHERE user_id='low-player'").fetchone()[0] == 5
print("PASS: migrations 0001-0007, verified-only broadcast publish, immutable audit, admin credit ledger, Bingo Dice and 777 atomic payouts, duplicate protection, insufficient-funds rejection and immutable game history")

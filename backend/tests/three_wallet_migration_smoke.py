import pathlib
import sqlite3
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"

class ThreeWalletMigrationTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        migrations = sorted(MIGRATIONS.glob("*.sql"))
        for migration in migrations[:-1]:
            self.db.executescript(migration.read_text())
        self.db.execute("INSERT INTO wallets(user_id,balance) VALUES('legacy-player',321)")
        self.db.executescript(migrations[-1].read_text())

    def tearDown(self):
        self.db.close()

    def wallet(self, uid, kind, amount=0):
        self.db.execute(
            "INSERT OR IGNORE INTO player_coin_wallets(user_id,wallet_type,balance) VALUES(?,?,?)",
            (uid, kind, amount),
        )

    def balance(self, uid, kind):
        return self.db.execute(
            "SELECT balance FROM player_coin_wallets WHERE user_id=? AND wallet_type=?",
            (uid, kind),
        ).fetchone()[0]

    def transaction(self, key, kind, src, src_type, dst, dst_type, amount, actor="admin"):
        self.db.execute(
            """INSERT INTO coin_wallet_transactions
            (id,idempotency_key,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)""",
            (key,key,kind,src,src_type,dst,dst_type,amount,actor,"2026-12-31T00:00:00Z"),
        )

    def test_existing_balance_is_migrated_to_golden(self):
        self.assertEqual(self.balance("legacy-player","GOLDEN"), 321)

    def test_referral_wallet_cannot_be_used_for_game(self):
        self.wallet("player","REFERRAL",100)
        with self.assertRaises(sqlite3.IntegrityError):
            self.transaction("g1","GAME_STAKE","player","REFERRAL",None,None,10,"player")

    def test_wallet_switch_blocks_spend_and_preserves_balance(self):
        self.wallet("player","GIFT",100)
        self.db.execute("UPDATE wallet_controls SET gift_enabled=0 WHERE id=1")
        with self.assertRaises(sqlite3.IntegrityError):
            self.transaction("g2","ADMIN_TRANSFER","player","GIFT","admin","GIFT",20)
        self.assertEqual(self.balance("player","GIFT"),100)

    def test_enabled_golden_transfer_moves_exact_amount(self):
        self.wallet("admin","GOLDEN",500)
        self.wallet("player","GOLDEN",0)
        self.transaction("g3","ADMIN_TRANSFER","admin","GOLDEN","player","GOLDEN",125)
        self.assertEqual(self.balance("admin","GOLDEN"),375)
        self.assertEqual(self.balance("player","GOLDEN"),125)

    def test_admin_gift_credit_is_separate_from_golden(self):
        # Gift wallet must be enabled before the admin can credit it.
        self.wallet("admin","GOLDEN",100)
        self.wallet("player","GIFT",0)
        self.wallet("player","GOLDEN",0)
        self.db.execute("UPDATE wallet_controls SET gift_enabled=1 WHERE id=1")
        self.transaction("g4","ADMIN_TRANSFER","admin","GOLDEN","player","GIFT",70)
        self.assertEqual(self.balance("player","GIFT"),70)
        self.assertEqual(self.balance("player","GOLDEN"),0)

    def test_rejected_exchange_refunds_source_and_marks_request_rejected(self):
        self.wallet("player","GIFT",60)
        self.wallet("admin","GIFT",0)
        self.wallet("admin","GOLDEN",0)
        self.db.execute("INSERT OR IGNORE INTO wallets(user_id,balance) VALUES('admin',0)")
        self.db.execute("INSERT OR IGNORE INTO wallets(user_id,balance) VALUES('player',0)")
        self.wallet("player","GOLDEN",0)
        self.db.execute("UPDATE wallet_controls SET gift_enabled=1 WHERE id=1")
        self.transaction("dep-reject-1","EXCHANGE_DEPOSIT","player","GIFT","admin","GIFT",20,"player")
        self.db.execute("""INSERT INTO wallet_exchange_requests
            (id,idempotency_key,user_id,source_wallet_type,source_amount,target_wallet_type,target_amount,status,deposit_transaction_id,created_at)
            VALUES('req-reject-1','key-reject-1','player','GIFT',20,'GOLDEN',10,'PENDING','dep-reject-1','now')""")
        self.transaction("exchange_refund_req-reject-1","EXCHANGE_PAYOUT","admin","GIFT","player","GIFT",20,"admin")
        row=self.db.execute("SELECT status,payout_transaction_id FROM wallet_exchange_requests WHERE id='req-reject-1'").fetchone()
        self.assertEqual(row,("REJECTED","exchange_refund_req-reject-1"))
        self.assertEqual(self.balance("player","GIFT"),60)
        self.assertEqual(self.balance("admin","GIFT"),0)

    def test_exchange_request_deposits_source_and_admin_payout_is_typed(self):
        self.wallet("player","REFERRAL",80)
        self.wallet("admin","REFERRAL",0)
        self.wallet("admin","GOLDEN",100)
        self.db.execute("INSERT OR IGNORE INTO wallets(user_id,balance) VALUES('admin',0)")
        self.db.execute("INSERT OR IGNORE INTO wallets(user_id,balance) VALUES('player',0)")
        self.wallet("player","GOLDEN",0)
        self.db.execute("UPDATE wallet_controls SET referral_enabled=1 WHERE id=1")
        self.db.execute("UPDATE wallet_exchange_settings SET enabled=1,source_amount=40,target_wallet_type='GOLDEN',target_amount=15 WHERE source_wallet_type='REFERRAL'")
        deposit_id="dep-1"
        self.transaction(deposit_id,"EXCHANGE_DEPOSIT","player","REFERRAL","admin","REFERRAL",40,"player")
        self.db.execute("""INSERT INTO wallet_exchange_requests
            (id,idempotency_key,user_id,source_wallet_type,source_amount,target_wallet_type,target_amount,status,deposit_transaction_id,created_at)
            VALUES('req-1','key-req-1','player','REFERRAL',40,'GOLDEN',15,'PENDING','dep-1','now')""")
        self.transaction("exchange_payout_req-1","EXCHANGE_PAYOUT","admin","GOLDEN","player","GOLDEN",15,"admin")
        row=self.db.execute("SELECT status,payout_transaction_id FROM wallet_exchange_requests WHERE id='req-1'").fetchone()
        self.assertEqual(row,("APPROVED","exchange_payout_req-1"))
        self.assertEqual(self.balance("admin","GOLDEN"),85)
        self.assertEqual(self.balance("player","GOLDEN"),15)
        self.assertEqual(self.balance("admin","REFERRAL"),40)

    def test_admin_can_fund_player_gift_from_admin_gift_wallet(self):
        self.wallet("admin","GIFT",200)
        self.wallet("admin","GOLDEN",900)
        self.wallet("player","GIFT",0)
        self.db.execute("UPDATE wallet_controls SET gift_enabled=1 WHERE id=1")
        self.transaction("gift-source-1","ADMIN_TRANSFER","admin","GIFT","player","GIFT",75)
        self.assertEqual(self.balance("admin","GIFT"),125)
        self.assertEqual(self.balance("admin","GOLDEN"),900)
        self.assertEqual(self.balance("player","GIFT"),75)

    def test_referral_bonus_requires_referral_wallet_enabled(self):
        self.wallet("admin","GOLDEN",500)
        self.wallet("player","REFERRAL",0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.transaction("referral-off-1","REFERRAL_BONUS","admin","GOLDEN","player","REFERRAL",25)
        self.assertEqual(self.balance("admin","GOLDEN"),500)
        self.assertEqual(self.balance("player","REFERRAL"),0)

if __name__ == "__main__":
    unittest.main()

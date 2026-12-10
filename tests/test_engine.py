import unittest

from flagright_mock.engine import ApiError, Engine, load_rules

T0 = 1_700_000_000_000
MIN = 60_000
HOUR = 3_600_000


def make_engine() -> Engine:
    e = Engine(load_rules())
    e.create_user("CONSUMER", {"userId": "alice", "name": "Alice Tan"})
    e.create_user("BUSINESS", {"userId": "bob", "name": "Bob Pte Ltd"})
    e.create_user("BUSINESS", {"userId": "bad", "name": "Test Sanctioned Person"})
    return e


def tx(tx_id, ts=T0, amount=100, origin="alice", dest="bob", country=None):
    t = {
        "transactionId": tx_id,
        "type": "TRANSFER",
        "timestamp": ts,
        "originUserId": origin,
        "destinationUserId": dest,
        "originAmountDetails": {"transactionAmount": amount, "transactionCurrency": "SGD"},
    }
    if country:
        t["destinationAmountDetails"] = {"country": country}
    return t


class EngineTests(unittest.TestCase):
    def test_small_payment_is_allowed(self):
        r = make_engine().verify_transaction(tx("t1"))
        self.assertEqual(r["status"], "ALLOW")
        self.assertIsNone(r["alertId"])

    def test_users_must_exist_first(self):
        with self.assertRaises(ApiError) as cm:
            make_engine().verify_transaction(tx("t1", origin="ghost"))
        self.assertEqual(cm.exception.status, 400)

    def test_duplicate_transaction_rejected(self):
        e = make_engine()
        e.verify_transaction(tx("t1"))
        with self.assertRaises(ApiError) as cm:
            e.verify_transaction(tx("t1"))
        self.assertEqual(cm.exception.status, 409)

    def test_amount_threshold_flags_and_opens_alert(self):
        r = make_engine().verify_transaction(tx("t1", amount=12_000))
        self.assertEqual(r["status"], "FLAG")
        self.assertEqual([h["ruleId"] for h in r["hitRules"]], ["R-1"])
        self.assertTrue(r["alertId"].startswith("A-"))

    def test_high_risk_country_flags(self):
        r = make_engine().verify_transaction(tx("t1", country="KP"))
        self.assertEqual(r["status"], "FLAG")
        self.assertIn("R-2", [h["ruleId"] for h in r["hitRules"]])

    def test_velocity_flags_sixth_in_an_hour(self):
        e = make_engine()
        statuses = [e.verify_transaction(tx(f"t{i}", ts=T0 + i * MIN))["status"] for i in range(6)]
        self.assertEqual(statuses[:5], ["ALLOW"] * 5)
        self.assertEqual(statuses[5], "FLAG")

    def test_structuring_flags_third_just_below_threshold(self):
        e = make_engine()
        out = [e.verify_transaction(tx(f"t{i}", ts=T0 + i * 2 * HOUR, amount=9_500))["status"] for i in range(3)]
        self.assertEqual(out, ["ALLOW", "ALLOW", "FLAG"])

    def test_watchlist_blocks(self):
        r = make_engine().verify_transaction(tx("t1", dest="bad"))
        self.assertEqual(r["status"], "BLOCK")

    def test_closing_alert_records_outcome(self):
        e = make_engine()
        alert_id = e.verify_transaction(tx("t1", amount=12_000))["alertId"]
        closed = e.close_alert(alert_id, "FALSE_POSITIVE")
        self.assertEqual((closed["status"], closed["outcome"]), ("CLOSED", "FALSE_POSITIVE"))
        with self.assertRaises(ApiError):
            e.close_alert(alert_id, "MAYBE")


if __name__ == "__main__":
    unittest.main()

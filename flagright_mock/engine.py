"""Rule engine for the transaction-monitoring mock.

Educational only. The rules are simple, illustrative examples of the kinds of
checks a transaction-monitoring system runs. They are not Flagright's rules.
"""
from __future__ import annotations

import itertools
import json
import os
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_RULES_PATH = os.path.join(HERE, "..", "rules.json")

VALID_TYPES = {"DEPOSIT", "WITHDRAWAL", "TRANSFER", "PAYMENT", "REFUND", "OTHER"}


class ApiError(Exception):
    """Raised for client errors; carries an HTTP status code."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def load_rules(path: str | None = None) -> dict:
    with open(path or DEFAULT_RULES_PATH, encoding="utf-8") as f:
        return json.load(f)


class Engine:
    """In-memory store plus rule evaluation. One instance = one 'tenant'."""

    def __init__(self, rules: dict | None = None):
        self.rules = rules if rules is not None else load_rules()
        self.users: dict[str, dict] = {}
        self.transactions: dict[str, dict] = {}
        self.history: dict[str, list[tuple[int, float]]] = defaultdict(list)
        self.alerts: dict[str, dict] = {}
        self._alert_seq = itertools.count(1)

    # ---- users -------------------------------------------------------
    def create_user(self, kind: str, payload: dict) -> dict:
        user_id = payload.get("userId")
        if not user_id or not isinstance(user_id, str):
            raise ApiError(400, "userId is required")
        if user_id in self.users:
            raise ApiError(409, f"user {user_id} already exists")
        name = payload.get("name")
        if not name:
            # Real payloads carry richer KYC/KYB detail; the mock only needs a name.
            raise ApiError(400, "name is required in this mock")
        self.users[user_id] = {"kind": kind, "name": name, **payload}
        return {"userId": user_id, "kind": kind}

    # ---- transactions ------------------------------------------------
    def verify_transaction(self, tx: dict) -> dict:
        tx_id = tx.get("transactionId")
        if not tx_id:
            raise ApiError(400, "transactionId is required")
        if tx_id in self.transactions:
            raise ApiError(409, f"transaction {tx_id} already exists")
        if tx.get("type") not in VALID_TYPES:
            raise ApiError(400, f"type must be one of {sorted(VALID_TYPES)}")
        ts = tx.get("timestamp")
        if not isinstance(ts, int):
            raise ApiError(400, "timestamp (epoch milliseconds, integer) is required")

        origin, dest = tx.get("originUserId"), tx.get("destinationUserId")
        if not origin and not dest:
            raise ApiError(400, "originUserId or destinationUserId is required")
        # Mirrors the documented behaviour: users must exist before transactions.
        for label, uid in (("originUserId", origin), ("destinationUserId", dest)):
            if uid and uid not in self.users:
                raise ApiError(400, f"{label} {uid} has not been created")

        amount = self._amount(tx)
        hits = self._evaluate(tx, amount, origin, dest)
        status = self._status(hits)

        self.transactions[tx_id] = tx
        if origin:
            self.history[origin].append((ts, amount))

        alert_id = None
        if status != "ALLOW":
            alert_id = self._open_alert(tx_id, hits, status)

        return {
            "transactionId": tx_id,
            "status": status,
            "hitRules": [{"ruleId": h["ruleId"], "ruleName": h["ruleName"]} for h in hits],
            "alertId": alert_id,
        }

    @staticmethod
    def _amount(tx: dict) -> float:
        details = tx.get("originAmountDetails") or {}
        amount = details.get("transactionAmount")
        if not isinstance(amount, (int, float)) or amount < 0:
            raise ApiError(400, "originAmountDetails.transactionAmount must be a non-negative number")
        return float(amount)

    def _evaluate(self, tx, amount, origin, dest) -> list[dict]:
        r, hits = self.rules, []
        limit = r["amount_threshold"]["limit"]

        if amount >= limit:
            hits.append(self._hit("R-1", "Amount at or above threshold", r["amount_threshold"]["action"]))

        country = (tx.get("destinationAmountDetails") or {}).get("country")
        if country and country.upper() in r["high_risk_country"]["countries"]:
            hits.append(self._hit("R-2", "High-risk destination country", r["high_risk_country"]["action"]))

        if origin:
            ts = tx["timestamp"]
            v = r["velocity"]
            window = v["window_minutes"] * 60_000
            recent = [t for t, _ in self.history[origin] if ts - window <= t <= ts]
            if len(recent) + 1 > v["max_count"]:
                hits.append(self._hit("R-3", "High transaction velocity", v["action"]))

            s = r["structuring"]
            window = s["window_hours"] * 3_600_000
            low = limit * s["band_low_pct"]
            # Only fires when *this* payment is just under the threshold and it
            # is at least the min_count-th such payment inside the window.
            if low <= amount < limit:
                near = [a for t, a in self.history[origin] if ts - window <= t <= ts and low <= a < limit]
                if len(near) + 1 >= s["min_count"]:
                    hits.append(self._hit("R-4", "Repeated amounts just below threshold", s["action"]))

        if dest:
            name = self.users[dest]["name"].strip().upper()
            if name in (n.upper() for n in r["watchlist"]["names"]):
                hits.append(self._hit("R-5", "Counterparty on toy watchlist", r["watchlist"]["action"]))
        return hits

    @staticmethod
    def _hit(rule_id: str, name: str, action: str) -> dict:
        return {"ruleId": rule_id, "ruleName": name, "action": action}

    @staticmethod
    def _status(hits: list[dict]) -> str:
        if any(h["action"] == "BLOCK" for h in hits):
            return "BLOCK"
        return "FLAG" if hits else "ALLOW"

    # ---- alerts ------------------------------------------------------
    def _open_alert(self, tx_id: str, hits: list[dict], status: str) -> str:
        alert_id = f"A-{next(self._alert_seq)}"
        self.alerts[alert_id] = {
            "alertId": alert_id,
            "transactionId": tx_id,
            "status": "OPEN",
            "decision": status,
            "rules": [h["ruleId"] for h in hits],
            "outcome": None,
        }
        return alert_id

    def list_alerts(self) -> list[dict]:
        return list(self.alerts.values())

    def close_alert(self, alert_id: str, outcome: str) -> dict:
        alert = self.alerts.get(alert_id)
        if not alert:
            raise ApiError(404, f"alert {alert_id} not found")
        if outcome not in {"TRUE_POSITIVE", "FALSE_POSITIVE"}:
            raise ApiError(400, "outcome must be TRUE_POSITIVE or FALSE_POSITIVE")
        alert["status"], alert["outcome"] = "CLOSED", outcome
        return alert

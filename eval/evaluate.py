"""Precision / recall on synthetic data, with a threshold sweep.

Why this exists: cutting false positives is only good if true positives are
kept. This script makes that trade-off visible with numbers.

IMPORTANT: the data is synthetic and the suspicious patterns were written by me
to match the mock's rules, so results are illustrative of the *trade-off*, not
of any real system's performance.

Run:  python -m eval.evaluate [--seed 7]
"""
from __future__ import annotations

import argparse
import copy
import random

from flagright_mock.engine import Engine, load_rules

DAY = 86_400_000
BASE_TS = 1_700_000_000_000
COUNTRIES = ["SG", "HK", "TH", "ID", "MY", "US", "GB", "AU"]


def build_dataset(seed: int):
    rnd = random.Random(seed)
    users = [{"userId": f"u{i}", "name": f"User {i}"} for i in range(300)]
    users.append({"userId": "w1", "name": "TEST SANCTIONED PERSON"})
    uid = lambda: f"u{rnd.randrange(300)}"
    txs: list[tuple[dict, bool]] = []

    def add(ts, origin, dest, amount, country, suspicious):
        txs.append(({
            "transactionId": f"t{len(txs) + 1}", "type": "TRANSFER", "timestamp": int(ts),
            "originUserId": origin, "destinationUserId": dest,
            "originAmountDetails": {"transactionAmount": round(amount, 2), "transactionCurrency": "SGD"},
            "destinationAmountDetails": {"country": country},
        }, suspicious))

    # Normal activity, plus ~4% legitimate large payments (a classic source of false positives).
    for _ in range(3000):
        amount = rnd.uniform(10_000, 40_000) if rnd.random() < 0.04 else min(rnd.lognormvariate(6.2, 0.9), 9_000)
        add(BASE_TS + rnd.random() * 7 * DAY, uid(), uid(), amount, rnd.choice(COUNTRIES), False)

    # Injected suspicious patterns (all transactions in a pattern are labelled suspicious).
    for _ in range(12):  # structuring: repeated amounts just under 10,000
        u, t0 = uid(), BASE_TS + rnd.random() * 6 * DAY
        for k in range(4):
            add(t0 + k * 2.5 * 3_600_000, u, uid(), rnd.uniform(9_300, 9_900), rnd.choice(COUNTRIES), True)
    for _ in range(12):  # velocity burst
        u, t0 = uid(), BASE_TS + rnd.random() * 6 * DAY
        for k in range(8):
            add(t0 + k * 3 * 60_000, u, uid(), rnd.uniform(200, 900), rnd.choice(COUNTRIES), True)
    for _ in range(10):  # high-risk destination
        add(BASE_TS + rnd.random() * 7 * DAY, uid(), uid(), rnd.uniform(300, 5_000), rnd.choice(["KP", "IR"]), True)
    for _ in range(10):  # toy watchlist counterparty
        add(BASE_TS + rnd.random() * 7 * DAY, uid(), "w1", rnd.uniform(300, 5_000), rnd.choice(COUNTRIES), True)
    for _ in range(8):   # large suspicious payments
        add(BASE_TS + rnd.random() * 7 * DAY, uid(), uid(), rnd.uniform(15_000, 60_000), rnd.choice(COUNTRIES), True)

    txs.sort(key=lambda p: p[0]["timestamp"])
    return users, txs


def run(limit: int, users, txs, base_rules):
    rules = copy.deepcopy(base_rules)
    rules["amount_threshold"]["limit"] = limit
    engine = Engine(rules)
    for u in users:
        engine.create_user("CONSUMER", u)
    tp = fp = fn = tn = 0
    for tx, suspicious in txs:
        flagged = engine.verify_transaction(dict(tx))["status"] != "ALLOW"
        if flagged and suspicious: tp += 1
        elif flagged: fp += 1
        elif suspicious: fn += 1
        else: tn += 1
    return tp, fp, fn, tn


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    users, txs = build_dataset(args.seed)
    n_susp = sum(1 for _, s in txs if s)
    print(f"seed={args.seed}  transactions={len(txs)}  suspicious={n_susp}  ({n_susp / len(txs):.1%})\n")
    print("| amount threshold | alerts | true pos | false pos | missed (FN) | precision | recall | share of alerts that are false |")
    print("|---|---|---|---|---|---|---|---|")
    base = load_rules()
    for limit in (5_000, 10_000, 20_000, 50_000):
        tp, fp, fn, tn = run(limit, users, txs, base)
        alerts = tp + fp
        precision = tp / alerts if alerts else 0
        recall = tp / (tp + fn) if tp + fn else 0
        print(f"| {limit:,} | {alerts} | {tp} | {fp} | {fn} | {precision:.0%} | {recall:.0%} | {1 - precision:.0%} |")
    print("\nRead it as: raising the threshold removes false positives, but past a point it also lets suspicious activity through.")


if __name__ == "__main__":
    main()

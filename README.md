# flagright-txm-flow-lab

A small learning project: a **local mock** of the transaction-monitoring integration order described in [Flagright's public API documentation](https://docs.flagright.com), plus a precision/recall experiment on synthetic data.

> **What this is not.** It is not affiliated with Flagright, contains no Flagright code, and does not call any real API. Endpoint paths follow the public docs; field names and responses are simplified, and the rules are illustrative examples I wrote, not Flagright's rules. It is not production software and not compliance advice. Check the official API reference for real payloads.

## Why I built it

I come from payments and FX sales and wanted to understand, step by step, how a transaction-monitoring system sits inside a payment flow: what has to exist first, what gets sent, what comes back, and what an analyst does next.

## The flow it models

1. **Create the customers first.** `POST /consumer/users` and `POST /business/users`. A transaction that references an unknown user is rejected (the public docs say users must exist before you verify transactions).
2. **Send each payment for verification.** `POST /transactions` with the origin and destination users and the amount. The mock returns `ALLOW`, `FLAG` or `BLOCK`, with the rules that hit.
3. **Flagged payments open an alert.** `GET /management/alerts` lists the analyst queue.
4. **An analyst closes it** as a true or false positive. `PATCH /management/alerts/{id}` (mock-only convenience).

| Endpoint | In the public docs | In this mock |
|---|---|---|
| `POST /consumer/users`, `POST /business/users` | Yes | Simplified: needs `userId` and `name` |
| `POST /transactions` (verify) | Yes | Simplified payload and response |
| `GET /management/alerts` | A management API with alert endpoints exists | Mock-only list endpoint |
| `PATCH /management/alerts/{id}` | n/a | Mock-only, to close alerts |
| `x-api-key` header | Yes | Any non-empty value is accepted. **Never commit a real key.** |

## Live demo (no install)

**[Open the interactive demo](https://ploypalintan.github.io/flagright-txm-flow-lab/)**: send payments, watch the rules decide, work the alert queue, and see precision and recall change. It is a JavaScript port of the same engine (`docs/engine.js`) and runs entirely in your browser. Nothing is sent anywhere.

## Run it locally (Python 3.10+, no dependencies)

```bash
python3 -m flagright_mock.server       # terminal 1: http://127.0.0.1:8080
bash demo.sh                           # terminal 2: walks through the flow with curl
python3 -m unittest discover -s tests -t .   # 12 Python tests
node --test tests/engine.test.js       # 9 tests for the browser engine
python3 -m eval.evaluate               # precision/recall experiment
```

## The illustrative rules (`rules.json`)

| Rule | What it checks | Result |
|---|---|---|
| R-1 | Amount at or above a threshold | FLAG |
| R-2 | Destination country on a high-risk list | FLAG |
| R-3 | More than N transactions from one customer in an hour | FLAG |
| R-4 | Several amounts just under the threshold within 24 hours (structuring) | FLAG |
| R-5 | Counterparty name on a toy watchlist | BLOCK |

## The experiment: fewer false positives vs missed activity

`eval/evaluate.py` generates synthetic transactions (3,000 normal ones, including some legitimate large payments, plus injected suspicious patterns), runs them through the engine, and sweeps the amount threshold.

| amount threshold | alerts | true pos | false pos | missed (FN) | precision | recall | share of alerts that are false |
|---|---|---|---|---|---|---|---|
| 5,000 | 240 | 114 | 126 | 58 | 48% | 66% | 52% |
| 10,000 | 199 | 90 | 109 | 82 | 45% | 52% | 55% |
| 20,000 | 139 | 66 | 73 | 106 | 47% | 38% | 53% |
| 50,000 | 63 | 62 | 1 | 110 | 98% | 36% | 2% |

**How to read it:** at a 50,000 threshold almost every alert is real (precision 98%), but recall drops to 36%, meaning most suspicious activity is no longer caught. A headline like "93% fewer false positives" is only good news if the true positives survive, so the right follow-up question is *how was recall measured?*

**Limits:** the data is synthetic and the suspicious patterns were written to match the rules, so this shows the *trade-off*, not how any real system performs. Early transactions in a pattern (the first two near-threshold payments, the first five in a velocity burst) can't be flagged yet, which is why some misses remain at every threshold.

## What I'd explore next

- Webhooks and batch transaction events from the public docs.
- Pricing and sizing: how transaction volume, analyst seats and data fields per transaction drive the shape of a contract.
- How rule simulation on historical data (a feature described on Flagright's site) would change the threshold decision above.

## License

MIT. See `LICENSE`.

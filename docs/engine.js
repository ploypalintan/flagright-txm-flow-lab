/* Browser/Node port of flagright_mock/engine.py.
 * Educational simulation only. Not Flagright's code or rules. */
(function (root) {
  "use strict";

  const DEFAULT_RULES = {
    amount_threshold: { limit: 10000, action: "FLAG" },
    high_risk_country: { countries: ["KP", "IR"], action: "FLAG" },
    velocity: { max_count: 5, window_minutes: 60, action: "FLAG" },
    structuring: { band_low_pct: 0.9, min_count: 3, window_hours: 24, action: "FLAG" },
    watchlist: { names: ["TEST SANCTIONED PERSON", "EXAMPLE BLOCKED LTD"], action: "BLOCK" },
  };
  const VALID_TYPES = ["DEPOSIT", "WITHDRAWAL", "TRANSFER", "PAYMENT", "REFUND", "OTHER"];

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  class Engine {
    constructor(rules) {
      this.rules = JSON.parse(JSON.stringify(rules || DEFAULT_RULES));
      this.users = new Map();
      this.transactions = new Map();
      this.history = new Map(); // userId -> [[ts, amount], ...]
      this.alerts = new Map();
      this.alertSeq = 0;
    }

    createUser(kind, payload) {
      const userId = payload && payload.userId;
      if (!userId || typeof userId !== "string") throw new ApiError(400, "userId is required");
      if (this.users.has(userId)) throw new ApiError(409, `user ${userId} already exists`);
      if (!payload.name) throw new ApiError(400, "name is required in this mock");
      this.users.set(userId, Object.assign({ kind }, payload));
      return { userId, kind };
    }

    verifyTransaction(tx) {
      const id = tx.transactionId;
      if (!id) throw new ApiError(400, "transactionId is required");
      if (this.transactions.has(id)) throw new ApiError(409, `transaction ${id} already exists`);
      if (!VALID_TYPES.includes(tx.type)) throw new ApiError(400, `type must be one of ${VALID_TYPES.join(", ")}`);
      if (!Number.isInteger(tx.timestamp)) throw new ApiError(400, "timestamp (epoch milliseconds, integer) is required");

      const origin = tx.originUserId;
      const dest = tx.destinationUserId;
      if (!origin && !dest) throw new ApiError(400, "originUserId or destinationUserId is required");
      for (const [label, uid] of [["originUserId", origin], ["destinationUserId", dest]]) {
        if (uid && !this.users.has(uid)) throw new ApiError(400, `${label} ${uid} has not been created`);
      }

      const amount = this.amountOf(tx);
      const hits = this.evaluate(tx, amount, origin, dest);
      const status = hits.some((h) => h.action === "BLOCK") ? "BLOCK" : hits.length ? "FLAG" : "ALLOW";

      this.transactions.set(id, tx);
      if (origin) {
        if (!this.history.has(origin)) this.history.set(origin, []);
        this.history.get(origin).push([tx.timestamp, amount]);
      }
      let alertId = null;
      if (status !== "ALLOW") alertId = this.openAlert(id, hits, status);
      return {
        transactionId: id,
        status,
        hitRules: hits.map((h) => ({ ruleId: h.ruleId, ruleName: h.ruleName })),
        alertId,
      };
    }

    amountOf(tx) {
      const d = tx.originAmountDetails || {};
      const a = d.transactionAmount;
      if (typeof a !== "number" || !isFinite(a) || a < 0) {
        throw new ApiError(400, "originAmountDetails.transactionAmount must be a non-negative number");
      }
      return a;
    }

    evaluate(tx, amount, origin, dest) {
      const r = this.rules;
      const hits = [];
      const hit = (ruleId, ruleName, action) => hits.push({ ruleId, ruleName, action });
      const limit = r.amount_threshold.limit;

      if (amount >= limit) hit("R-1", "Amount at or above threshold", r.amount_threshold.action);

      const country = (tx.destinationAmountDetails || {}).country;
      if (country && r.high_risk_country.countries.includes(String(country).toUpperCase())) {
        hit("R-2", "High-risk destination country", r.high_risk_country.action);
      }

      if (origin) {
        const ts = tx.timestamp;
        const past = this.history.get(origin) || [];

        const v = r.velocity;
        const vWindow = v.window_minutes * 60000;
        const recent = past.filter(([t]) => ts - vWindow <= t && t <= ts);
        if (recent.length + 1 > v.max_count) hit("R-3", "High transaction velocity", v.action);

        const s = r.structuring;
        const sWindow = s.window_hours * 3600000;
        const low = limit * s.band_low_pct;
        // Only fires when this payment is itself just under the threshold and is
        // at least the min_count-th such payment inside the window.
        if (amount >= low && amount < limit) {
          const near = past.filter(([t, a]) => ts - sWindow <= t && t <= ts && a >= low && a < limit);
          if (near.length + 1 >= s.min_count) hit("R-4", "Repeated amounts just below threshold", s.action);
        }
      }

      if (dest) {
        const name = String(this.users.get(dest).name).trim().toUpperCase();
        if (r.watchlist.names.some((n) => n.toUpperCase() === name)) {
          hit("R-5", "Counterparty on toy watchlist", r.watchlist.action);
        }
      }
      return hits;
    }

    openAlert(transactionId, hits, decision) {
      const alertId = `A-${++this.alertSeq}`;
      this.alerts.set(alertId, {
        alertId,
        transactionId,
        status: "OPEN",
        decision,
        rules: hits.map((h) => h.ruleId),
        outcome: null,
      });
      return alertId;
    }

    listAlerts() {
      return Array.from(this.alerts.values());
    }

    closeAlert(alertId, outcome) {
      const alert = this.alerts.get(alertId);
      if (!alert) throw new ApiError(404, `alert ${alertId} not found`);
      if (outcome !== "TRUE_POSITIVE" && outcome !== "FALSE_POSITIVE") {
        throw new ApiError(400, "outcome must be TRUE_POSITIVE or FALSE_POSITIVE");
      }
      alert.status = "CLOSED";
      alert.outcome = outcome;
      return alert;
    }
  }

  const api = { Engine, ApiError, DEFAULT_RULES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TxmMock = api;
})(typeof window !== "undefined" ? window : globalThis);

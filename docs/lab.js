/* Financial Crime Flow Lab: pure logic for the browser demo and Node tests.
 * Educational simulation only. Every merchant, threshold, FX rate, dataset and
 * default here is ILLUSTRATIVE synthetic data. Not Flagright's code, rules or figures. */
(function (root) {
  "use strict";

  const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;

  class LabError extends Error {}

  // ---------- Illustrative configuration ----------
  const DEFAULTS = Object.freeze({
    fxToSGD: { SGD: 1, HKD: 0.17 },               // illustrative fixed rate, not a market rate
    trancheBounds: [10000, 50000, 100000, 200000], // upper bounds (inclusive) of R0..R3, SGD
    b1Multiplier: 10,                               // flag above 10x the merchant's typical ticket
    minHistoryDays: 30,                             // below this, the baseline is not trusted
    velocityRules: [
      { id: "V1", minCount: 5, windowMs: 1 * MIN, label: "1 minute" },
      { id: "V2", minCount: 20, windowMs: 5 * MIN, label: "5 minutes" },
      { id: "V3", minCount: 50, windowMs: 15 * MIN, label: "15 minutes" },
      { id: "V4", minCount: 100, windowMs: 1 * HOUR, label: "1 hour" },
      { id: "V5", minCount: 500, windowMs: 24 * HOUR, label: "24 hours" },
    ],
  });

  const MERCHANTS = Object.freeze([
    { id: "SG-RST-001", name: "Laksa Lane Dining (synthetic)", industry: "Restaurant chain", country: "SG",
      currency: "SGD", channels: ["POS", "QR"], typicalTicket: 45, typicalPerHour: 40, historyDays: 900 },
    { id: "HK-ELC-002", name: "Harbour Circuit Electronics (synthetic)", industry: "Electronics retail", country: "HK",
      currency: "HKD", channels: ["POS", "ONLINE"], typicalTicket: 4500, typicalPerHour: 12, historyDays: 700 },
    { id: "HK-NEW-003", name: "Kowloon Start Trading (synthetic)", industry: "Newly onboarded SME", country: "HK",
      currency: "HKD", channels: ["QR", "ONLINE"], typicalTicket: null, typicalPerHour: null, historyDays: 0 },
  ]);

  // ---------- Helpers ----------
  const fmt = (n, d = 2) => Number(n).toLocaleString("en-SG", { minimumFractionDigits: d, maximumFractionDigits: d });
  const round2 = (n) => Math.round(n * 100) / 100;
  const isNum = (n) => typeof n === "number" && Number.isFinite(n);

  function getMerchant(id) {
    const m = MERCHANTS.find((x) => x.id === id);
    if (!m) throw new LabError(`Unknown merchant "${id}". Every event needs a known merchant ID.`);
    return m;
  }

  function toSGD(amount, currency, fx = DEFAULTS.fxToSGD) {
    if (!isNum(amount) || amount < 0) throw new LabError("Amount must be a number of 0 or more.");
    const rate = fx[currency];
    if (!isNum(rate) || rate <= 0) throw new LabError(`No illustrative FX rate for ${currency}.`);
    return { amountSGD: round2(amount * rate), rate };
  }

  // Seeded PRNG so every demo run is reproducible.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Monetary tranches (mutually exclusive) ----------
  function validateBounds(bounds) {
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every((b) => isNum(b) && b > 0)) {
      throw new LabError("Tranche bounds must be four positive numbers.");
    }
    for (let i = 1; i < bounds.length; i++) {
      if (bounds[i] <= bounds[i - 1]) throw new LabError("Tranche bounds must increase from R0 to R3.");
    }
  }

  function trancheOf(amountSGD, bounds = DEFAULTS.trancheBounds) {
    if (!isNum(amountSGD) || amountSGD < 0) throw new LabError("Amount must be a number of 0 or more.");
    validateBounds(bounds);
    const b = bounds.map((x) => fmt(x, 0));
    const v = `S$${fmt(amountSGD)}`;
    for (let i = 0; i < bounds.length; i++) {
      if (amountSGD <= bounds[i]) {
        const condition = i === 0 ? `amountSGD ≤ ${b[0]}` : `${b[i - 1]} < amountSGD ≤ ${b[i]}`;
        const evaluated = i === 0 ? `${v} ≤ ${b[0]} → true` : `${b[i - 1]} < ${v} ≤ ${b[i]} → true`;
        return { id: `R${i}`, condition, evaluated };
      }
    }
    return { id: "R4", condition: `amountSGD > ${b[3]}`, evaluated: `${v} > ${b[3]} → true` };
  }

  // ---------- B1: amount against the merchant's own baseline ----------
  function evaluateB1(merchant, amountSGD, cfg = {}) {
    const mult = cfg.b1Multiplier ?? DEFAULTS.b1Multiplier;
    const minHist = cfg.minHistoryDays ?? DEFAULTS.minHistoryDays;
    const fx = cfg.fxToSGD ?? DEFAULTS.fxToSGD;
    if (!merchant) throw new LabError("Missing merchant: cannot apply a merchant baseline.");
    if (!isNum(mult) || mult <= 0) throw new LabError("Baseline multiplier must be a positive number.");
    if (merchant.historyDays < minHist || merchant.typicalTicket == null) {
      return {
        ruleId: "B1", decision: "REVIEW", fired: null,
        reason: `Not enough history: ${merchant.historyDays} days on record, the baseline needs at least ${minHist}.`,
        condition: `historyDays ≥ ${minHist}`,
        evaluated: `${merchant.historyDays} ≥ ${minHist} → false, so the baseline rule is not evaluated`,
      };
    }
    const ticketSGD = toSGD(merchant.typicalTicket, merchant.currency, fx).amountSGD;
    const limit = round2(mult * ticketSGD);
    const fired = amountSGD > limit;
    return {
      ruleId: "B1", decision: fired ? "FLAG" : "ALLOW", fired, limit,
      reason: fired
        ? `Amount is above ${mult}× this merchant's typical ticket.`
        : `Amount is within ${mult}× this merchant's typical ticket.`,
      condition: `amountSGD > ${mult} × typicalTicketSGD`,
      evaluated: `S$${fmt(amountSGD)} > ${mult} × S$${fmt(ticketSGD)} (= S$${fmt(limit)}) → ${fired}`,
    };
  }

  function evaluatePayment({ merchantId, amount, currency }, cfg = {}) {
    const merchant = getMerchant(merchantId);
    const { amountSGD, rate } = toSGD(amount, currency, cfg.fxToSGD ?? DEFAULTS.fxToSGD);
    return {
      merchant, amount, currency, amountSGD, rate,
      tranche: trancheOf(amountSGD, cfg.trancheBounds ?? DEFAULTS.trancheBounds),
      b1: evaluateB1(merchant, amountSGD, cfg),
    };
  }

  // ---------- Velocity on rolling windows ----------
  // The window ending at event i covers (t_i - W, t_i]: an event exactly W earlier is outside.
  function evaluateVelocity(events, rules = DEFAULTS.velocityRules) {
    const ts = events.map((e) => e.timestamp);
    for (let i = 1; i < ts.length; i++) {
      if (ts[i] < ts[i - 1]) throw new LabError("Events must be sorted by timestamp.");
    }
    return rules.map((r) => {
      if (!Number.isInteger(r.minCount) || r.minCount < 1 || !isNum(r.windowMs) || r.windowMs <= 0) {
        throw new LabError(`Rule ${r.id} needs a whole-number count of 1 or more and a positive window.`);
      }
      let lo = 0, max = 0, peakIndex = -1;
      for (let i = 0; i < ts.length; i++) {
        while (ts[lo] <= ts[i] - r.windowMs) lo++;
        const c = i - lo + 1;
        if (c > max) { max = c; peakIndex = i; }
      }
      const fired = max >= r.minCount;
      return {
        ruleId: r.id, minCount: r.minCount, windowMs: r.windowMs, label: r.label,
        maxCount: max, peakIndex, fired,
        peakEnd: peakIndex >= 0 ? ts[peakIndex] : null,
        condition: `count of events in any rolling ${r.label} window ≥ ${r.minCount}`,
        evaluated: `peak ${max} ≥ ${r.minCount} → ${fired}`,
      };
    });
  }

  // ---------- Burst generator ----------
  const PATTERNS = ["even", "sudden", "intermittent", "gradual", "identical"];
  const PATTERN_LABELS = {
    even: "Evenly spread",
    sudden: "Sudden concentrated burst",
    intermittent: "Several intermittent bursts",
    gradual: "Gradually increasing",
    identical: "Repeated identical amounts",
  };
  const T0 = Date.UTC(2026, 2, 2, 3, 0, 0); // 2026-03-02 11:00 SGT/HKT, illustrative

  function generateBurst({ merchantId, count, amount, windowMinutes, pattern, seed = 7, start = T0 }) {
    const merchant = getMerchant(merchantId);
    if (!Number.isInteger(count) || count < 1 || count > 2000) throw new LabError("Number of transactions must be a whole number from 1 to 2,000.");
    if (!isNum(amount) || amount <= 0) throw new LabError("Amount must be more than 0.");
    if (!isNum(windowMinutes) || windowMinutes <= 0 || windowMinutes > 2880) throw new LabError("Time window must be more than 0 and at most 2,880 minutes (48 hours).");
    if (!PATTERNS.includes(pattern)) throw new LabError(`Pattern must be one of ${PATTERNS.join(", ")}.`);

    const rnd = mulberry32(seed);
    const W = windowMinutes * MIN;
    const offsets = [];
    for (let i = 0; i < count; i++) {
      const f = i / count; // position in [0, 1)
      let o;
      switch (pattern) {
        case "even":
        case "identical":
          o = f * W; break;
        case "sudden": {
          const head = Math.ceil(count * 0.9);
          o = i < head ? (i / head) * 0.1 * W : (0.1 + ((i - head) / Math.max(1, count - head)) * 0.9) * W;
          break;
        }
        case "intermittent": {
          const cluster = Math.min(2, Math.floor(f * 3));
          const within = (f * 3) - cluster;
          o = ([0.1, 0.45, 0.8][cluster] + within * 0.05) * W;
          break;
        }
        case "gradual":
          o = Math.sqrt(f) * W; break; // density rises linearly over the window
      }
      offsets.push(Math.round(o));
    }
    offsets.sort((a, b) => a - b);
    const burstId = `B-${merchant.id}-${seed}-${pattern}`;
    const events = offsets.map((o, i) => ({
      transactionId: `${burstId}-${String(i + 1).padStart(4, "0")}`,
      merchantId: merchant.id,
      timestamp: start + o,
      amount: pattern === "identical" ? amount : round2(amount * (0.8 + 0.4 * rnd())),
      currency: merchant.currency,
    }));
    return { burstId, merchant, pattern, windowMs: W, start, events };
  }

  // One alert per burst, however many rules fire on the same activity.
  function aggregateAlert(burst, results) {
    const fired = results.filter((r) => r.fired);
    if (!fired.length) return null;
    return {
      alertId: `ALT-${burst.burstId}`,
      dedupKey: `${burst.merchant.id}|${burst.burstId}`,
      merchantId: burst.merchant.id,
      ruleIds: fired.map((r) => r.ruleId),
      eventCount: burst.events.length,
      firstEvent: burst.events[0].transactionId,
      lastEvent: burst.events[burst.events.length - 1].transactionId,
    };
  }

  // ---------- Labelled dataset and rule simulation ----------
  // 300 events, 30 labelled suspicious, built group by group so the counts are exact
  // and only the values inside each group come from the seeded PRNG.
  function buildDataset(seed = 42) {
    const rnd = mulberry32(seed);
    const between = (a, b) => a + (b - a) * rnd();
    const int = (a, b) => Math.floor(between(a, b + 1));
    const groups = [
      // [count, suspicious, amount range SGD, 1h count range, description]
      [225, false, [10, 3000], [1, 15], "Normal everyday payment"],
      [30, false, [12000, 40000], [1, 5], "Legitimate large payment"],
      [13, false, [20, 800], [22, 35], "Legitimate peak-hour trading"],
      [2, false, [60000, 90000], [1, 3], "Legitimate very large payment"],
      [12, true, [50, 900], [25, 60], "Labelled suspicious: rapid burst"],
      [9, true, [15000, 45000], [1, 5], "Labelled suspicious: large payment"],
      [3, true, [60000, 150000], [1, 4], "Labelled suspicious: very large payment"],
      [6, true, [2000, 8000], [3, 12], "Labelled suspicious: subtle pattern no rule here catches"],
    ];
    const rows = [];
    for (const [n, suspicious, [a0, a1], [c0, c1], kind] of groups) {
      for (let i = 0; i < n; i++) {
        rows.push({ amountSGD: round2(between(a0, a1)), count1h: int(c0, c1), suspicious, kind });
      }
    }
    // Deterministic shuffle, then IDs.
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    return rows.map((r, i) => Object.assign({ id: `SIM-${String(i + 1).padStart(3, "0")}` }, r));
  }

  function validateSimRule(rule) {
    if (!isNum(rule.amountThreshold) || rule.amountThreshold <= 0) throw new LabError("Amount threshold must be more than 0.");
    if (!Number.isInteger(rule.velocityCount) || rule.velocityCount < 1) throw new LabError("Velocity count must be a whole number of 1 or more.");
  }

  const ratio = (a, b) => (b === 0 ? null : a / b);

  // Rule: alert if amountSGD ≥ amountThreshold OR count1h ≥ velocityCount.
  function simulate(rule, data) {
    validateSimRule(rule);
    let tp = 0, fp = 0, tn = 0, fn = 0;
    for (const d of data) {
      const alert = d.amountSGD >= rule.amountThreshold || d.count1h >= rule.velocityCount;
      if (alert && d.suspicious) tp++;
      else if (alert) fp++;
      else if (d.suspicious) fn++;
      else tn++;
    }
    return { tp, fp, tn, fn, alerts: tp + fp, total: data.length,
      precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
  }

  const pct = (x) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);

  function compare(existingRule, proposedRule, data) {
    const existing = simulate(existingRule, data);
    const proposed = simulate(proposedRule, data);
    const alertChange = ratio(proposed.alerts - existing.alerts, existing.alerts); // null if no existing alerts
    const fewerAlerts = proposed.alerts < existing.alerts;
    const recallDrop = existing.recall != null && proposed.recall != null && proposed.recall < existing.recall;
    let warning = null;
    if (fewerAlerts && recallDrop) {
      const missed = proposed.fn - existing.fn;
      warning = `Alerts fall ${pct(-alertChange)} (${existing.alerts} → ${proposed.alerts}) but recall falls from ` +
        `${pct(existing.recall)} to ${pct(proposed.recall)}: ${missed} more labelled suspicious ` +
        `event${missed === 1 ? "" : "s"} would be missed. Fewer alerts is not an improvement if detection gets weaker.`;
    }
    return { existing, proposed, alertChange, warning };
  }

  const PRESET = Object.freeze({
    existing: { amountThreshold: 10000, velocityCount: 20 },
    proposed: { amountThreshold: 50000, velocityCount: 20 },
  });

  // ---------- Rule change ownership ----------
  // Elapsed calendar days and labour hours are kept apart: they measure different things.
  const OWNERSHIP_DEFAULTS = Object.freeze({
    changesPerQuarter: 8, todayDays: 21, todayHours: 12, directDays: 2, directHours: 6,
  });

  function ownership(input) {
    const keys = Object.keys(OWNERSHIP_DEFAULTS);
    for (const k of keys) {
      if (!isNum(input[k]) || input[k] < 0) throw new LabError(`${k} must be a number of 0 or more.`);
    }
    if (!Number.isInteger(input.changesPerQuarter)) throw new LabError("Rule changes per quarter must be a whole number.");
    const n = input.changesPerQuarter;
    return {
      elapsed: {
        perChange: { today: input.todayDays, direct: input.directDays, difference: input.todayDays - input.directDays },
        quarterTotal: { today: n * input.todayDays, direct: n * input.directDays, difference: n * (input.todayDays - input.directDays) },
      },
      labour: {
        perChange: { today: input.todayHours, direct: input.directHours, difference: input.todayHours - input.directHours },
        quarterTotal: { today: n * input.todayHours, direct: n * input.directHours, difference: n * (input.todayHours - input.directHours) },
      },
    };
  }

  // ---------- Shared rule settings (one editable copy drives every scenario) ----------
  function windowLabel(minutes) {
    if (minutes >= 60 && minutes % 60 === 0) { const h = minutes / 60; return `${h} hour${h === 1 ? "" : "s"}`; }
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  function defaultRuleSettings() {
    return {
      trancheBounds: DEFAULTS.trancheBounds.slice(),
      b1Multiplier: DEFAULTS.b1Multiplier,
      minHistoryDays: DEFAULTS.minHistoryDays,
      fxHKD: DEFAULTS.fxToSGD.HKD,
      velocity: DEFAULTS.velocityRules.map((r) => ({ id: r.id, minCount: r.minCount, windowMinutes: r.windowMs / MIN })),
      alertRule: Object.assign({}, PRESET.existing),
    };
  }

  function velocityRulesFrom(list) {
    return list.map((v) => ({ id: v.id, minCount: v.minCount, windowMs: v.windowMinutes * MIN, label: windowLabel(v.windowMinutes) }));
  }

  // ---------- Q4 workload (one quarter = three months; never annualised) ----------
  const Q4_DEFAULTS = Object.freeze({ alertsPerQuarter: 3000, minutesPerAlert: 20, analystHoursPerQuarter: 1200 });
  const Q4_MULTIPLIERS = Object.freeze([1.5, 2, 3]);

  function nonNegative(v, name) {
    if (!isNum(v) || v < 0) throw new LabError(`${name} must be a number of 0 or more.`);
  }

  function q4Workload(input) {
    nonNegative(input.alertsPerQuarter, "Alerts per quarter");
    nonNegative(input.minutesPerAlert, "Minutes per alert");
    nonNegative(input.analystHoursPerQuarter, "Analyst hours per quarter");
    nonNegative(input.multiplier, "Multiplier");
    const alerts = input.alertsPerQuarter * input.multiplier;
    const hoursNeeded = (alerts * input.minutesPerAlert) / 60;   // hours in this one quarter
    const gap = input.analystHoursPerQuarter - hoursNeeded;     // + spare, − short
    return {
      period: "quarter", months: 3, multiplier: input.multiplier,
      alerts, hoursNeeded, capacityHours: input.analystHoursPerQuarter,
      shortHours: gap < 0 ? -gap : 0, spareHours: gap > 0 ? gap : 0,
      utilisation: ratio(hoursNeeded, input.analystHoursPerQuarter), // null when capacity is 0
    };
  }

  function q4Scenarios(input, multipliers) {
    return (multipliers || Q4_MULTIPLIERS).map((m) => q4Workload(Object.assign({}, input, { multiplier: m })));
  }

  // ---------- Analyst hours released by a rule change: false alarms avoided only ----------
  function hoursReleased(input) {
    for (const k of ["falseAlarmsBefore", "falseAlarmsAfter"]) {
      if (!Number.isInteger(input[k]) || input[k] < 0) throw new LabError(`${k} must be a whole number of 0 or more.`);
    }
    nonNegative(input.minutesPerAlert, "Minutes per alert");
    const falseAlarmsAvoided = input.falseAlarmsBefore - input.falseAlarmsAfter; // negative = more false alarms
    return { falseAlarmsAvoided, hours: (falseAlarmsAvoided * input.minutesPerAlert) / 60 };
  }

  // ---------- Status scales (colour is always shown with its word) ----------
  const STATUS = Object.freeze({
    ALLOW: { word: "Allow", tone: "green" }, REVIEW: { word: "Review", tone: "yellow" }, FLAG: { word: "Flag", tone: "orange" },
    Quiet: { word: "Quiet", tone: "green" }, Watch: { word: "Watch", tone: "yellow" },
    Elevated: { word: "Elevated", tone: "orange" }, High: { word: "High", tone: "red" },
    Better: { word: "Better", tone: "green" }, Worse: { word: "Worse", tone: "red" }, Same: { word: "Same", tone: "neutral" },
    Saved: { word: "Saved", tone: "green" }, More: { word: "More", tone: "yellow" },
    Faster: { word: "Faster", tone: "green" }, Slower: { word: "Slower", tone: "yellow" },
  });

  // 02: checks fired → 0 Quiet, 1–2 Watch, 3–4 Elevated, 5+ High.
  function spikeStatus(fired) {
    if (!Number.isInteger(fired) || fired < 0) throw new LabError("Checks fired must be a whole number of 0 or more.");
    return fired === 0 ? "Quiet" : fired <= 2 ? "Watch" : fired <= 4 ? "Elevated" : "High";
  }

  // 03: fall in recall, in whole percentage points (positive = worse). null if either is n/a.
  function recallDropPoints(before, after) {
    if (before == null || after == null) return null;
    return Math.round((before - after) * 100);
  }
  // none Quiet, up to 10 Watch, 11–25 Elevated, over 25 High.
  function recallSeverity(before, after) {
    const d = recallDropPoints(before, after);
    if (d == null || d <= 0) return "Quiet";
    return d <= 10 ? "Watch" : d <= 25 ? "Elevated" : "High";
  }

  // 04: size of a change as a whole percent of the starting value; null when the start is 0.
  function percentChange(before, after) {
    nonNegative(before, "Starting value");
    nonNegative(after, "New value");
    return before === 0 ? null : Math.round((Math.abs(before - after) / before) * 100);
  }

  // 01: how many times the typical ticket a payment is; null when there is no typical ticket.
  function ticketMultiple(amountSGD, typicalSGD) {
    nonNegative(amountSGD, "Amount");
    if (typicalSGD == null || typicalSGD === 0) return null;
    nonNegative(typicalSGD, "Typical ticket");
    return amountSGD / typicalSGD;
  }

  // ---------- All page wording in one place. Inputs are already-formatted strings. ----------
  const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
  const WORDS = {
    merchants: {
      headline: {
        FLAG: (x) => `${x.times} times the typical ticket. An analyst looks.`,
        ALLOW: (x) => `${x.times} times the typical ticket, inside the ${x.mult}× limit. No alert.`,
        REVIEW: (x) => `${x.days} days of history, needs ${x.min}. A person reviews.`,
      },
      seeing: (x) => `A ${x.amount} payment at ${x.merchant}, band ${x.band}.`,
      means: {
        FLAG: (x) => `It is above this merchant's limit of ${x.limit}, so it needs a look.`,
        ALLOW: (x) => `It is within this merchant's limit of ${x.limit}, so it is normal here.`,
        REVIEW: () => "There is not enough history to judge it, so a person decides.",
      },
      can: (x) => `Change the ${x.mult}× limit or the ${x.min}-day minimum.`,
      cost: {
        FLAG: (x) => `one review, about ${x.min} minutes, against a missed case.`,
        ALLOW: (x) => `no false alarm, about ${x.min} analyst minutes not spent.`,
        REVIEW: (x) => `one review now, about ${x.min} minutes, instead of a guess.`,
      },
    },
    spikes: {
      headline: (x) => x.fired === 0 ? "No check reached its count. No alert."
        : x.fired === 1 ? `1 of ${x.total} checks fired. One alert.`
        : `${x.fired} of ${x.total} checks fired on the same payments. One alert, not ${x.fired}.`,
      seeing: (x) => `${x.n} payments over ${x.spread} at ${x.merchant}.`,
      means: (x) => x.fired === 0 ? "The payments are spread out enough that no window reached its count."
        : x.fired === 1 ? `The spike in ${x.windows} fired: one case to review.`
        : `Spikes in ${x.windows} all fired, but it is still one case to review.`,
      can: () => "Change spike windows and counts.",
    },
    alerts: {
      headline: (x) => {
        const alerts = x.dir === "down" ? `Alerts fall ${x.alertPct}%` : x.dir === "up" ? `Alerts rise ${x.alertPct}%` : "Alerts stay the same";
        if (x.drop > 0) return `Real problems caught fall ${x.drop} points. ${alerts}, but ${plural(x.missed, "more real problem is", "more real problems are")} missed.`;
        if (x.dir === "down") return `${alerts} and no more real problems are missed.`;
        if (x.dir === "up") return `${alerts}: more work for analysts.`;
        return "No change in alerts or in real problems caught.";
      },
      seeing: (x) => `Proposed rule ${x.proposed}, replayed on 300 example payments.`,
      means: (x) => `Alerts go from ${x.a} to ${x.b}; real problems caught go from ${x.ra} to ${x.rb}.`,
      can: () => "Change the current rule on Rules, or try a proposal below.",
      cost: (x) => x.drop > 0 ? `${x.hours} hours released does not cover ${plural(x.missed, "missed case", "missed cases")}.` : x.hoursText,
    },
    changes: {
      headline: (x) => `Per change: ${x.daysPart}, ${x.hoursPart}.`,
      seeing: (x) => `${plural(x.n, "change", "changes")} a quarter: today ${x.td} days and ${x.th} staff hours each.`,
      means: (x) => `Analyst-made: ${x.dd} days and ${x.dh} hours each, ${x.qd} staff hours a quarter instead of ${x.qt}.`,
      can: () => "Edit the settings on Rules; testing and approval stay.",
    },

    // Popovers that open next to a control after a Try button or a deliberate change (1 to 2 sentences).
    pop: {
      merchants: {
        FLAG: (x) => `Flag. ${x.amount} is ${x.times} times ${x.merchant}'s typical ticket, so an analyst looks. It sits in band ${x.band}.`,
        ALLOW: (x) => `Allow. ${x.amount} is ${x.times} times ${x.merchant}'s typical ticket, inside its ${x.mult}× limit, so there is no alert. It sits in band ${x.band}.`,
        REVIEW: (x) => `Review. ${x.merchant} has ${x.days} days of history, under the ${x.min} needed, so a person decides. It sits in band ${x.band}.`,
      },
      spikes: (x) => x.fired === 0
        ? `Quiet. No check reached its count on ${x.n} payments over ${x.spread}, so there is no alert.`
        : `${x.word}. ${x.fired} of ${x.total} checks fired on ${x.n} payments over ${x.spread}, and together they make one alert.`,
      q4: (x) => x.short > 0
        ? `At ${x.mult} peak the quarter needs ${x.needed} analyst hours, but only ${x.cap} are available. That is ${x.shortText} hours short.`
        : `At ${x.mult} peak the quarter needs ${x.needed} analyst hours of the ${x.cap} available, leaving ${x.spareText} spare.`,
      alerts: (x) => x.drop > 0
        ? `${x.word}. Alerts go from ${x.a} to ${x.b}, but real problems caught fall from ${x.ra} to ${x.rb}.`
        : x.drop < 0 ? `${x.word}. Alerts go from ${x.a} to ${x.b}, and real problems caught rise from ${x.ra} to ${x.rb}.`
        : `${x.word}. Alerts go from ${x.a} to ${x.b}, and real problems caught stay at ${x.rb}.`,
      hours: (x) => !x.relOk ? "Minutes per alert must be 0 or more."
        : x.drop > 0 ? `At ${x.minutes} minutes per alert, ${x.hours} analyst hours are released on these 300 payments. That does not cover ${plural(x.missed, "more missed case", "more missed cases")}.`
        : x.hoursText,
      changes: (x) => `${x.word}. Each change goes live in ${x.dd} days instead of ${x.td}, with ${x.dh} staff hours instead of ${x.th}.`,
      rules: {
        edge: (x) => `Band R${x.i} now ends at ${x.edge}. On 01 the payment sits in band ${x.band}.`,
        b1: (x) => `The limit is now ${x.mult} times the typical ticket. On 01, ${x.merchant} gets ${x.word}.`,
        min: (x) => `Merchants now need ${x.min} days of history. On 01, ${x.merchant} gets ${x.word}.`,
        spike: (x) => `${x.name} now needs ${x.count} payments. On 02, ${x.fired} of ${x.total} checks fire.`,
        fx: (x) => `HK$1 is now S$${x.fx}. On 01 the payment is ${x.amount}.`,
        alert: (x) => `The current rule now alerts at ${x.amt} or ${x.vel} payments an hour. On 03 it raises ${x.alerts} alerts.`,
      },
      invalid: () => "This value can't be used yet. Fix it to see the result.",
    },

    // Impact tab cards: benefit headline, one proof number (from the live scenarios, which start at the defaults), owner tag.
    impact: {
      cards: [
        { headline: "A new merchant gets a person's review, not a guess", owner: "Analyst proposes" },
        { headline: "A burst becomes one alert, not a flood", owner: "Analyst proposes" },
        { headline: "See what a change would miss before you approve it", owner: "Needs approval" },
        { headline: "Rule changes go live in days, not weeks", owner: "Needs approval" },
      ],
      proof: {
        merchants: (x) => x.distinct > 1 ? `${x.amount}: ${x.distinct} different answers` : `${x.amount}: same answer everywhere`,
        spikes: (x) => x.short > 0 ? `${x.hours} hours short at ${x.mult} peak` : `${x.hours} hours spare at ${x.mult} peak`,
        alerts: (x) => `${x.ra} to ${x.rb} caught`,
        changes: (x) => `${x.d1} to ${x.d2} days`,
        invalid: (tab) => `Check the inputs on ${tab}`,
      },
    },

    // Fixed page text set at load.
    page: {
      impactSubtitle: "How one rule change plays out. Example numbers.",
      impactCentre: "Hypothesis: you can handle a peak without adding analysts or catching less. Test it with your numbers.",
      impactAlso: "Also in the platform, not shown here: investigations, screening, case management. To confirm: approval and audit trail, setup time.",
      impactNext: "Next step: share your last three rule changes and your peak volume. We'll show this on your numbers.",
      rulesAnalystColumn: "Analyst proposes, in this demo",
      changesHeading: "Rule changes: days to go live, hours of work",
      disclaimer: "Illustrative demo. Example data and figures.",
    },

    // Hover or keyboard focus on "i" labels.
    tips: {
      band: (x) => x.i === 0 ? `R0 is any payment up to and including ${x.to}. A band adds context; it never raises an alert by itself.`
        : x.last ? `R${x.i} is any payment above ${x.from}. A band adds context; it never raises an alert by itself.`
        : `R${x.i} runs from above ${x.from} up to and including ${x.to}. A band adds context; it never raises an alert by itself.`,
      b1: (x) => `Flags a payment above ${x.mult} times the merchant's typical ticket. With under ${x.min} days of history, a person reviews instead.`,
      spike: (x) => `Fires when ${x.count} or more payments land within any ${x.window}.` + (x.max == null ? "" : ` On 02 now, the busiest ${x.window} had ${x.max}.`),
      merchant: {
        FLAG: (x) => `Flag for ${x.merchant}: ${x.amount} is above its ${x.limit} limit, so an analyst looks.`,
        ALLOW: (x) => `Allow for ${x.merchant}: ${x.amount} is within its ${x.limit} limit, so there is no alert.`,
        REVIEW: (x) => `Review for ${x.merchant}: only ${x.days} days of history, so a person decides.`,
      },
      spikeResult: (x) => `${x.fired ? "Fired" : "Not fired"}: the busiest ${x.window} had ${x.max} payments, and this check needs ${x.min}.`,
    },
  };

  const api = {
    SEC, MIN, HOUR, DAY, T0, LabError, DEFAULTS, MERCHANTS, PATTERNS, PATTERN_LABELS, PRESET, OWNERSHIP_DEFAULTS,
    windowLabel, defaultRuleSettings, velocityRulesFrom,
    fmt, pct, mulberry32, getMerchant, toSGD, trancheOf, evaluateB1, evaluatePayment,
    evaluateVelocity, generateBurst, aggregateAlert, buildDataset, simulate, compare, ownership,
    Q4_DEFAULTS, Q4_MULTIPLIERS, q4Workload, q4Scenarios, hoursReleased,
    STATUS, WORDS, spikeStatus, recallDropPoints, recallSeverity, percentChange, ticketMultiple,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FlowLab = api;
})(typeof window !== "undefined" ? window : globalThis);

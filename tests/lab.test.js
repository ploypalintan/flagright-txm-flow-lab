// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const L = require("../docs/lab.js");

const { MIN, HOUR } = L;
const ev = (offsetsMs) => offsetsMs.map((o, i) => ({ transactionId: `t${i}`, timestamp: L.T0 + o }));
const fired = (results) => results.filter((r) => r.fired).map((r) => r.ruleId);

// ---------- Tranches ----------
test("tranche boundaries are mutually exclusive and inclusive at the top", () => {
  const cases = [
    [0, "R0"], [10000, "R0"], [10000.01, "R1"], [50000, "R1"], [50000.01, "R2"],
    [100000, "R2"], [100000.01, "R3"], [200000, "R3"], [200000.01, "R4"], [250000, "R4"],
  ];
  for (const [amount, id] of cases) assert.strictEqual(L.trancheOf(amount).id, id, `S$${amount}`);
});

test("tranche shows the exact condition evaluated", () => {
  const t = L.trancheOf(200000);
  assert.strictEqual(t.condition, "100,000 < amountSGD ≤ 200,000");
  assert.match(t.evaluated, /S\$200,000\.00 ≤ 200,000 → true/);
  assert.strictEqual(L.trancheOf(200000.01).condition, "amountSGD > 200,000");
});

test("tranche rejects bad amounts and bad bounds, accepts custom bounds", () => {
  assert.throws(() => L.trancheOf(-1), L.LabError);
  assert.throws(() => L.trancheOf(NaN), L.LabError);
  assert.throws(() => L.trancheOf(5, [10, 5, 20, 30]), L.LabError);
  assert.strictEqual(L.trancheOf(25, [10, 20, 30, 40]).id, "R2");
  assert.strictEqual(L.trancheOf(41, [10, 20, 30, 40]).id, "R4");
});

test("HKD is converted to SGD with the shown rate before tranching", () => {
  const r = L.evaluatePayment({ merchantId: "HK-ELC-002", amount: 1200000, currency: "HKD" });
  assert.strictEqual(r.rate, 0.17);
  assert.strictEqual(r.amountSGD, 204000);
  assert.strictEqual(r.tranche.id, "R4");
});

// ---------- Merchant context ----------
test("the same S$5,000 payment is flagged, allowed or sent to review depending on the merchant", () => {
  const d = (id) => L.evaluatePayment({ merchantId: id, amount: 5000, currency: "SGD" }).b1;
  const rst = d("SG-RST-001"), elc = d("HK-ELC-002"), sme = d("HK-NEW-003");
  assert.strictEqual(rst.decision, "FLAG");
  assert.match(rst.evaluated, /S\$5,000\.00 > 10 × S\$45\.00 \(= S\$450\.00\) → true/);
  assert.strictEqual(elc.decision, "ALLOW");
  assert.strictEqual(elc.limit, 7650);
  assert.strictEqual(sme.decision, "REVIEW");
  assert.match(sme.reason, /^Not enough history/);
});

test("unknown merchant is rejected, not silently processed", () => {
  assert.throws(() => L.evaluatePayment({ merchantId: "", amount: 10, currency: "SGD" }), /Unknown merchant/);
});

// ---------- Velocity windows ----------
test("5 events inside 59.999 seconds fire V1", () => {
  const r = L.evaluateVelocity(ev([0, 15000, 30000, 45000, 59999]));
  assert.deepStrictEqual(fired(r), ["V1"]);
  assert.strictEqual(r[0].maxCount, 5);
});

test("an event exactly one window earlier falls outside the window", () => {
  const r = L.evaluateVelocity(ev([0, 15000, 30000, 45000, 60000]));
  assert.strictEqual(r[0].maxCount, 4);
  assert.deepStrictEqual(fired(r), []);
});

test("V2 boundary: 20 events in 5 minutes minus 1 ms fires, exactly 5 minutes does not", () => {
  const inside = Array.from({ length: 20 }, (_, i) => Math.round((i * (5 * MIN - 1)) / 19));
  const edge = Array.from({ length: 20 }, (_, i) => Math.round((i * 5 * MIN) / 19));
  assert.ok(fired(L.evaluateVelocity(ev(inside))).includes("V2"));
  assert.ok(!fired(L.evaluateVelocity(ev(edge))).includes("V2"));
});

test("60 payments evenly in 4 minutes fire V1, V2 and V3 only, with one alert", () => {
  const burst = L.generateBurst({ merchantId: "SG-RST-001", count: 60, amount: 40, windowMinutes: 4, pattern: "even" });
  const r = L.evaluateVelocity(burst.events);
  assert.deepStrictEqual(fired(r), ["V1", "V2", "V3"]);
  const alert = L.aggregateAlert(burst, r);
  assert.deepStrictEqual(alert.ruleIds, ["V1", "V2", "V3"]);
  assert.strictEqual(alert.eventCount, 60);
});

test("no rule fires, so no alert", () => {
  const burst = L.generateBurst({ merchantId: "SG-RST-001", count: 3, amount: 40, windowMinutes: 60, pattern: "even" });
  assert.strictEqual(L.aggregateAlert(burst, L.evaluateVelocity(burst.events)), null);
});

test("empty event list gives zero counts and nothing fires", () => {
  const r = L.evaluateVelocity([]);
  assert.ok(r.every((x) => x.maxCount === 0 && !x.fired));
});

test("unsorted events are rejected", () => {
  assert.throws(() => L.evaluateVelocity(ev([1000, 0])), L.LabError);
});

test("every pattern returns the requested count, sorted, inside the window, and is reproducible", () => {
  for (const pattern of L.PATTERNS) {
    const spec = { merchantId: "HK-ELC-002", count: 137, amount: 500, windowMinutes: 30, pattern };
    const a = L.generateBurst(spec), b = L.generateBurst(spec);
    assert.strictEqual(a.events.length, 137, pattern);
    assert.deepStrictEqual(a.events, b.events, pattern);
    for (let i = 1; i < a.events.length; i++) assert.ok(a.events[i].timestamp >= a.events[i - 1].timestamp);
    assert.ok(a.events.every((e) => e.timestamp >= L.T0 && e.timestamp < L.T0 + 30 * MIN), pattern);
    assert.ok(a.events.every((e) => e.currency === "HKD"));
  }
  const same = L.generateBurst({ merchantId: "SG-RST-001", count: 10, amount: 88, windowMinutes: 5, pattern: "identical" });
  assert.ok(same.events.every((e) => e.amount === 88));
});

test("sudden burst concentrates activity and fires more short-window rules than even spread", () => {
  const base = { merchantId: "SG-RST-001", count: 60, amount: 40, windowMinutes: 30 };
  const even = fired(L.evaluateVelocity(L.generateBurst({ ...base, pattern: "even" }).events));
  const sudden = fired(L.evaluateVelocity(L.generateBurst({ ...base, pattern: "sudden" }).events));
  assert.deepStrictEqual(even, []); // 60 over 30 min: at most 30 in any 15-min window

  assert.deepStrictEqual(sudden, ["V1", "V2", "V3"]);
});

test("burst inputs are validated", () => {
  const ok = { merchantId: "SG-RST-001", count: 10, amount: 10, windowMinutes: 5, pattern: "even" };
  assert.throws(() => L.generateBurst({ ...ok, count: 0 }), L.LabError);
  assert.throws(() => L.generateBurst({ ...ok, count: 2.5 }), L.LabError);
  assert.throws(() => L.generateBurst({ ...ok, amount: 0 }), L.LabError);
  assert.throws(() => L.generateBurst({ ...ok, windowMinutes: 0 }), L.LabError);
  assert.throws(() => L.generateBurst({ ...ok, pattern: "random" }), L.LabError);
  assert.throws(() => L.generateBurst({ ...ok, merchantId: "X" }), /Unknown merchant/);
});

// ---------- Simulation ----------
test("dataset is fixed: 300 events, 30 suspicious, identical across runs", () => {
  const a = L.buildDataset(), b = L.buildDataset();
  assert.strictEqual(a.length, 300);
  assert.strictEqual(a.filter((d) => d.suspicious).length, 30);
  assert.deepStrictEqual(a, b);
});

test("preset: fewer alerts but recall 80% to 50% produces the red warning", () => {
  const c = L.compare(L.PRESET.existing, L.PRESET.proposed, L.buildDataset());
  assert.deepStrictEqual([c.existing.tp, c.existing.fp, c.existing.fn], [24, 45, 6]);
  assert.deepStrictEqual([c.proposed.tp, c.proposed.fp, c.proposed.fn], [15, 15, 15]);
  assert.strictEqual(c.existing.recall, 0.8);
  assert.strictEqual(c.proposed.recall, 0.5);
  assert.match(c.warning, /^Alerts fall 57% \(69 → 30\) but recall falls from 80% to 50%: 9 more/);
});

test("unchanged rule gives identical results and no warning", () => {
  const c = L.compare(L.PRESET.existing, L.PRESET.existing, L.buildDataset());
  assert.deepStrictEqual(c.existing, c.proposed);
  assert.strictEqual(c.warning, null);
});

test("zero denominators give n/a, not NaN or 0", () => {
  const data = L.buildDataset();
  const none = L.simulate({ amountThreshold: 1e12, velocityCount: 1e9 }, data);
  assert.strictEqual(none.alerts, 0);
  assert.strictEqual(none.precision, null);
  assert.strictEqual(none.recall, 0);
  const clean = L.simulate({ amountThreshold: 1, velocityCount: 1 }, data.filter((d) => !d.suspicious));
  assert.strictEqual(clean.recall, null);
  assert.strictEqual(clean.precision, 0);
  const empty = L.simulate({ amountThreshold: 1, velocityCount: 1 }, []);
  assert.strictEqual(empty.precision, null);
  assert.strictEqual(empty.recall, null);
  assert.strictEqual(L.pct(null), "n/a");
  const c = L.compare({ amountThreshold: 1e12, velocityCount: 1e9 }, L.PRESET.existing, data);
  assert.strictEqual(c.alertChange, null);
  assert.strictEqual(c.warning, null);
});

test("simulation rules are validated", () => {
  assert.throws(() => L.simulate({ amountThreshold: 0, velocityCount: 5 }, []), L.LabError);
  assert.throws(() => L.simulate({ amountThreshold: 10, velocityCount: 0 }, []), L.LabError);
});

// ---------- Ownership ----------
test("ownership keeps elapsed days and labour hours separate", () => {
  const o = L.ownership({ ...L.OWNERSHIP_DEFAULTS });
  assert.deepStrictEqual(o.elapsed.quarterTotal, { today: 168, direct: 16, difference: 152 });
  assert.deepStrictEqual(o.labour.quarterTotal, { today: 96, direct: 48, difference: 48 });
  assert.deepStrictEqual(o.elapsed.perChange, { today: 21, direct: 2, difference: 19 });
});

test("ownership with zero changes gives zeros; negatives and fractions are rejected", () => {
  const o = L.ownership({ ...L.OWNERSHIP_DEFAULTS, changesPerQuarter: 0 });
  assert.strictEqual(o.elapsed.quarterTotal.today, 0);
  assert.strictEqual(o.labour.quarterTotal.difference, 0);
  assert.throws(() => L.ownership({ ...L.OWNERSHIP_DEFAULTS, todayHours: -1 }), L.LabError);
  assert.throws(() => L.ownership({ ...L.OWNERSHIP_DEFAULTS, changesPerQuarter: 1.5 }), L.LabError);
  assert.throws(() => L.ownership({ ...L.OWNERSHIP_DEFAULTS, directDays: NaN }), L.LabError);
});

test("ownership shows a negative difference honestly when the direct path is slower", () => {
  const o = L.ownership({ ...L.OWNERSHIP_DEFAULTS, directHours: 15 });
  assert.strictEqual(o.labour.quarterTotal.difference, -24);
});

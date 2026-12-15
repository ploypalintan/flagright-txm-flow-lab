// Tests for the status-banner maths only.
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../docs/lab.js");

test("02 spike status: 0 Quiet, 1–2 Watch, 3–4 Elevated, 5 High", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(L.spikeStatus), ["Quiet", "Watch", "Watch", "Elevated", "Elevated", "High"]);
  assert.throws(() => L.spikeStatus(-1), L.LabError);
  assert.throws(() => L.spikeStatus(1.5), L.LabError);
});

test("02 default burst (60 in 4 minutes, 3 checks) is Elevated", () => {
  const burst = L.generateBurst({ merchantId: "SG-RST-001", count: 60, amount: 40, windowMinutes: 4, pattern: "even" });
  const fired = L.evaluateVelocity(burst.events).filter((r) => r.fired).length;
  assert.equal(L.spikeStatus(fired), "Elevated");
});

test("03 recall drop in points and severity boundaries", () => {
  assert.equal(L.recallDropPoints(0.8, 0.5), 30);
  assert.equal(L.recallDropPoints(0.5, 0.8), -30);
  assert.equal(L.recallDropPoints(null, 0.5), null);
  assert.equal(L.recallSeverity(0.8, 0.8), "Quiet");
  assert.equal(L.recallSeverity(0.5, 0.8), "Quiet");   // recall up
  assert.equal(L.recallSeverity(0.8, 0.79), "Watch");  // 1 point
  assert.equal(L.recallSeverity(0.8, 0.70), "Watch");  // 10 points
  assert.equal(L.recallSeverity(0.8, 0.69), "Elevated"); // 11 points
  assert.equal(L.recallSeverity(0.8, 0.55), "Elevated"); // 25 points
  assert.equal(L.recallSeverity(0.8, 0.54), "High");   // 26 points
  assert.equal(L.recallSeverity(null, 0.5), "Quiet");  // n/a: no severity
});

test("03 preset (80% to 50%) is High", () => {
  const c = L.compare(L.PRESET.existing, L.PRESET.proposed, L.buildDataset());
  assert.equal(L.recallSeverity(c.existing.recall, c.proposed.recall), "High");
});

test("04 percent change: 21 → 2 days is 90%, 12 → 6 hours is 50%, slower and zero start", () => {
  assert.equal(L.percentChange(21, 2), 90);
  assert.equal(L.percentChange(12, 6), 50);
  assert.equal(L.percentChange(4, 6), 50);   // 50% more
  assert.equal(L.percentChange(5, 5), 0);
  assert.equal(L.percentChange(0, 3), null);
  assert.throws(() => L.percentChange(-1, 2), L.LabError);
  assert.throws(() => L.percentChange(2, NaN), L.LabError);
});

test("01 ticket multiple: S$5,000 at a S$45 ticket is 111.1×; no ticket is n/a", () => {
  assert.equal(Math.round(L.ticketMultiple(5000, 45) * 10) / 10, 111.1);
  assert.equal(L.ticketMultiple(5000, null), null);
  assert.equal(L.ticketMultiple(5000, 0), null);
  assert.throws(() => L.ticketMultiple(-5, 45), L.LabError);
});

test("Every status has a word and a tone", () => {
  for (const s of Object.values(L.STATUS)) { assert.ok(s.word); assert.ok(["green", "yellow", "orange", "red", "neutral"].includes(s.tone)); }
});

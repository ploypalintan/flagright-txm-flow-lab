// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { Engine, ApiError } = require("../docs/engine.js");

const T0 = 1700000000000, MIN = 60000, HOUR = 3600000;

function makeEngine() {
  const e = new Engine();
  e.createUser("CONSUMER", { userId: "alice", name: "Alice Tan" });
  e.createUser("BUSINESS", { userId: "bob", name: "Bob Pte Ltd" });
  e.createUser("BUSINESS", { userId: "bad", name: "Test Sanctioned Person" });
  return e;
}
function tx(id, o = {}) {
  const t = {
    transactionId: id, type: "TRANSFER", timestamp: o.ts ?? T0,
    originUserId: o.origin ?? "alice", destinationUserId: o.dest ?? "bob",
    originAmountDetails: { transactionAmount: o.amount ?? 100, transactionCurrency: "SGD" },
  };
  if (o.country) t.destinationAmountDetails = { country: o.country };
  return t;
}

test("small payment is allowed", () => {
  const r = makeEngine().verifyTransaction(tx("t1"));
  assert.strictEqual(r.status, "ALLOW");
  assert.strictEqual(r.alertId, null);
});

test("users must exist first", () => {
  assert.throws(() => makeEngine().verifyTransaction(tx("t1", { origin: "ghost" })), (e) => e instanceof ApiError && e.status === 400);
});

test("duplicate transaction rejected", () => {
  const e = makeEngine();
  e.verifyTransaction(tx("t1"));
  assert.throws(() => e.verifyTransaction(tx("t1")), (err) => err.status === 409);
});

test("amount threshold flags and opens alert", () => {
  const r = makeEngine().verifyTransaction(tx("t1", { amount: 12000 }));
  assert.strictEqual(r.status, "FLAG");
  assert.deepStrictEqual(r.hitRules.map((h) => h.ruleId), ["R-1"]);
  assert.match(r.alertId, /^A-/);
});

test("high-risk country flags", () => {
  const r = makeEngine().verifyTransaction(tx("t1", { country: "KP" }));
  assert.strictEqual(r.status, "FLAG");
  assert.ok(r.hitRules.some((h) => h.ruleId === "R-2"));
});

test("velocity flags the sixth payment in an hour", () => {
  const e = makeEngine();
  const s = [];
  for (let i = 0; i < 6; i++) s.push(e.verifyTransaction(tx(`t${i}`, { ts: T0 + i * MIN })).status);
  assert.deepStrictEqual(s.slice(0, 5), Array(5).fill("ALLOW"));
  assert.strictEqual(s[5], "FLAG");
});

test("structuring flags the third near-threshold payment", () => {
  const e = makeEngine();
  const s = [0, 1, 2].map((i) => e.verifyTransaction(tx(`t${i}`, { ts: T0 + i * 2 * HOUR, amount: 9500 })).status);
  assert.deepStrictEqual(s, ["ALLOW", "ALLOW", "FLAG"]);
});

test("watchlist blocks", () => {
  assert.strictEqual(makeEngine().verifyTransaction(tx("t1", { dest: "bad" })).status, "BLOCK");
});

test("closing an alert records the outcome", () => {
  const e = makeEngine();
  const id = e.verifyTransaction(tx("t1", { amount: 12000 })).alertId;
  const closed = e.closeAlert(id, "FALSE_POSITIVE");
  assert.strictEqual(closed.status, "CLOSED");
  assert.strictEqual(closed.outcome, "FALSE_POSITIVE");
  assert.throws(() => e.closeAlert(id, "MAYBE"));
});

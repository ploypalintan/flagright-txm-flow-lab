// Tests for the Phase 3 maths only: Q4 workload and hours released.
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../docs/lab.js");

const base = { alertsPerQuarter: 3000, minutesPerAlert: 20, analystHoursPerQuarter: 1200 };

test("Q4 defaults: 3,000 alerts × 20 min = 1,000 hours a quarter at 1×", () => {
  assert.deepEqual(L.Q4_DEFAULTS, base);
  const r = L.q4Workload({ ...base, multiplier: 1 });
  assert.equal(r.hoursNeeded, 1000);
  assert.equal(r.spareHours, 200);
  assert.equal(r.shortHours, 0);
  assert.equal(r.period, "quarter");
  assert.equal(r.months, 3);
});

test("Q4 multipliers 1.5×, 2×, 3×: hours needed and hours short", () => {
  const rows = L.q4Scenarios(base);
  assert.deepEqual(rows.map((r) => r.multiplier), [1.5, 2, 3]);
  assert.deepEqual(rows.map((r) => r.alerts), [4500, 6000, 9000]);
  assert.deepEqual(rows.map((r) => r.hoursNeeded), [1500, 2000, 3000]);
  assert.deepEqual(rows.map((r) => r.shortHours), [300, 800, 1800]);
  assert.deepEqual(rows.map((r) => r.spareHours), [0, 0, 0]);
  assert.equal(rows[1].utilisation, 2000 / 1200);
});

test("Q4 hours are for one quarter, never multiplied by 12", () => {
  const r = L.q4Workload({ alertsPerQuarter: 60, minutesPerAlert: 60, analystHoursPerQuarter: 0, multiplier: 1 });
  assert.equal(r.hoursNeeded, 60);
  assert.notEqual(r.hoursNeeded, 720);
});

test("Q4 custom multiplier", () => {
  const r = L.q4Workload({ ...base, multiplier: 2.5 });
  assert.equal(r.hoursNeeded, 2500);
  assert.equal(r.shortHours, 1300);
});

test("Q4 zero capacity: everything needed is short, utilisation n/a", () => {
  const r = L.q4Workload({ ...base, analystHoursPerQuarter: 0, multiplier: 2 });
  assert.equal(r.hoursNeeded, 2000);
  assert.equal(r.shortHours, 2000);
  assert.equal(r.spareHours, 0);
  assert.equal(r.utilisation, null);
});

test("Q4 zero volume: no hours needed, all capacity spare", () => {
  const r = L.q4Workload({ ...base, alertsPerQuarter: 0, multiplier: 3 });
  assert.equal(r.hoursNeeded, 0);
  assert.equal(r.shortHours, 0);
  assert.equal(r.spareHours, 1200);
  assert.equal(r.utilisation, 0);
});

test("Q4 zero volume and zero capacity: nothing short, nothing spare, utilisation n/a", () => {
  const r = L.q4Workload({ alertsPerQuarter: 0, minutesPerAlert: 20, analystHoursPerQuarter: 0, multiplier: 2 });
  assert.equal(r.shortHours, 0);
  assert.equal(r.spareHours, 0);
  assert.equal(r.utilisation, null);
});

test("Q4 rejects negative and non-numeric input", () => {
  for (const k of ["alertsPerQuarter", "minutesPerAlert", "analystHoursPerQuarter", "multiplier"]) {
    for (const bad of [-1, NaN, Infinity, "20", undefined]) {
      assert.throws(() => L.q4Workload({ ...base, multiplier: 2, [k]: bad }), L.LabError, `${k}=${bad}`);
    }
  }
});

test("Hours released: false alarms avoided × minutes per alert (preset 45 → 15 at 20 min = 10 h)", () => {
  const ds = L.buildDataset();
  const c = L.compare(L.PRESET.existing, L.PRESET.proposed, ds);
  const r = L.hoursReleased({ falseAlarmsBefore: c.existing.fp, falseAlarmsAfter: c.proposed.fp, minutesPerAlert: 20 });
  assert.equal(r.falseAlarmsAvoided, 30);
  assert.equal(r.hours, 10);
});

test("Hours released counts only false alarms, not real problems dropped", () => {
  // Same false alarms before and after: no hours released, whatever happens to real-problem alerts.
  assert.equal(L.hoursReleased({ falseAlarmsBefore: 15, falseAlarmsAfter: 15, minutesPerAlert: 20 }).hours, 0);
});

test("Hours released is negative when false alarms rise, zero at 0 minutes", () => {
  assert.equal(L.hoursReleased({ falseAlarmsBefore: 10, falseAlarmsAfter: 16, minutesPerAlert: 30 }).hours, -3);
  assert.equal(L.hoursReleased({ falseAlarmsBefore: 45, falseAlarmsAfter: 15, minutesPerAlert: 0 }).hours, 0);
});

test("Hours released rejects negative and non-numeric input", () => {
  const ok = { falseAlarmsBefore: 45, falseAlarmsAfter: 15, minutesPerAlert: 20 };
  for (const [k, bad] of [["falseAlarmsBefore", -1], ["falseAlarmsAfter", 1.5], ["minutesPerAlert", -5], ["minutesPerAlert", NaN], ["falseAlarmsBefore", "45"]]) {
    assert.throws(() => L.hoursReleased({ ...ok, [k]: bad }), L.LabError, `${k}=${bad}`);
  }
});

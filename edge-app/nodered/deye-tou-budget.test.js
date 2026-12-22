'use strict';

// vp-wr-deye-tou-schreibbudget: the Deye ToU path's day budget of plan changes
// (concept §6.6, F12; profile deye_tou). The pure rule; the executor and plan
// node that embed it are driven over a whole day in deye-control.e2e.test.js.

const test = require('node:test');
const assert = require('node:assert');
const B = require('./deye-tou-budget');

// A wall-clock time of the plant (Berlin) in September 2026, summer time (UTC+2).
const at = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 2, mi);

// The budget's day and the minute of the active ToU program are the plant's
// clock, Europe/Berlin, whatever the zone of the process - UTC in the Docker
// box's Node-RED container: Berlin midnight starts the day in winter and in
// summer time, before UTC midnight does.
test('day and minute are the plant clock (Europe/Berlin), not the zone of the box', () => {
  const winter = Date.UTC(2026, 11, 22, 23, 30); // 23.12.2026 00:30 CET
  const summer = Date.UTC(2026, 5, 30, 22, 30); // 01.07.2026 00:30 CEST
  assert.strictEqual(B.touBudgetDay(winter), '2026-12-23');
  assert.strictEqual(B.plantMinute(winter), 30);
  assert.strictEqual(B.touBudgetDay(summer), '2026-07-01');
  assert.strictEqual(B.plantMinute(summer), 30);
  assert.strictEqual(B.plantMinute(Date.UTC(2026, 11, 22, 22, 59)), 23 * 60 + 59, '23:59 Berlin');
  assert.deepStrictEqual(B.touBudgetToday({ day: '2026-12-22', changes: 20, held: true }, winter),
    { day: '2026-12-23', changes: 0, held: false }, 'the spent budget of the day before is gone at Berlin midnight');
});

test('the budget is the profile statement inside (0, 20], else the Vorgabe 20', () => {
  assert.strictEqual(B.DEYE_TOU_PLAN_CHANGES_PER_DAY, 20);
  assert.strictEqual(B.touBudgetLimit(undefined), 20);
  assert.strictEqual(B.touBudgetLimit(6), 6, 'a profile may tighten it');
  assert.strictEqual(B.touBudgetLimit(40), 20, 'never loosen it');
  for (const bad of [0, -3, 2.5, NaN, '12', null]) assert.strictEqual(B.touBudgetLimit(bad), 20, String(bad));
});

test('the record belongs to the plant day; another day starts over, a corrupt count is spent', () => {
  const noon = at(2026, 9, 24, 12);
  assert.deepStrictEqual(B.touBudgetToday(undefined, noon), { day: '2026-09-24', changes: 0, held: false });
  const rec = { day: '2026-09-24', changes: 7, held: true };
  assert.deepStrictEqual(B.touBudgetToday(rec, at(2026, 9, 24, 23, 59)), rec);
  assert.deepStrictEqual(B.touBudgetToday(rec, at(2026, 9, 25, 0, 0)), { day: '2026-09-25', changes: 0, held: false });
  assert.strictEqual(B.touBudgetToday({ day: '2026-09-24', changes: 'x' }, noon).changes, 20,
    'fail-closed: EEPROM wear is not undone by a corrupt file');
});

test('a plan change needs room for itself AND the way back', () => {
  const b = (changes, held = false) => ({ day: '2026-09-24', changes, held });
  assert.strictEqual(B.touBudgetAdmits(b(0), 20), true);
  assert.strictEqual(B.touBudgetAdmits(b(18), 20), true, 'the 19th change leaves the 20th for the release');
  assert.strictEqual(B.touBudgetAdmits(b(19), 20), false);
  assert.strictEqual(B.touBudgetAdmits(b(3, true), 20), false, 'held stays held for the day');
  assert.strictEqual(B.touBudgetAdmits(b(4), 6), true);
  assert.strictEqual(B.touBudgetAdmits(b(5), 6), false);
  const why = B.touBudgetReason(b(20), 20);
  assert.match(why, /Tagesbudget der Zeitfenster-Steuerung erreicht \(20 von 20 Planwechseln/);
  assert.match(why, /eigenen Einstellung/);
  assert.deepStrictEqual(B.touBudgetReport(b(20, true), 20), { day: '2026-09-24', changes: 20, limit: 20, held: true });
});

// The executor + plan node protocol as a model over one day of 96 quarter hours,
// every one of them a plan change (the worst case the 900-s dwell still allows).
test('a whole day: 19 plan changes, the release, and the 21st change is refused', () => {
  let rec;
  let writes = 0;
  let released = false;
  const log = [];
  for (let q = 0; q < 96; q++) {
    const now = at(2026, 9, 24, 0, 0) + q * 15 * 60 * 1000;
    let b = B.touBudgetToday(rec, now);
    if (b.held) {
      // plan node: hand back once, then nothing
      if (!released) { released = true; rec = B.touBudgetCounted(b); writes++; log.push('release'); }
      else log.push('blocked');
      continue;
    }
    if (B.touBudgetAdmits(b, 20)) { rec = B.touBudgetCounted(b); writes++; log.push('change'); continue; }
    rec = B.touBudgetHeld(b); log.push('held');
  }
  assert.strictEqual(log.filter((x) => x === 'change').length, 19);
  assert.strictEqual(log[19], 'held', 'the 20th wanted change is held - its room is the way back');
  assert.strictEqual(log[20], 'release');
  assert.strictEqual(writes, 20, 'never more than 20 EEPROM plan writes in the day');
  assert.ok(log.slice(21).every((x) => x === 'blocked'), 'the 21st and every later change is refused');
  assert.deepStrictEqual(B.touBudgetToday(rec, at(2026, 9, 24, 23, 59)), { day: '2026-09-24', changes: 20, held: true });
  assert.strictEqual(B.touBudgetAdmits(B.touBudgetToday(rec, at(2026, 9, 25, 0, 0)), 20), true, 'the next day starts over');
});

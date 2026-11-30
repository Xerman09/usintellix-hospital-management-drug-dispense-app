import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeFor } from '../src/api/reportViews.js';
import { canRequestRefill } from '../src/api/refills.js';

/**
 * BUG-016: dates are the device's local calendar date, not UTC.
 *
 * Built from local components so the check holds in any TZ: 07:30 local is
 * the case that used to fail east of UTC (Manila is UTC+8).
 */
const earlyMorning = new Date(2026, 10, 30, 7, 30); // 30 Nov 2026, 07:30 local
const lateEvening = new Date(2026, 10, 30, 23, 30);

test('report "today" is the local date, early and late in the day', () => {
  assert.deepEqual(rangeFor('today', earlyMorning), { date_from: '2026-11-30', date_to: '2026-11-30' });
  assert.deepEqual(rangeFor('today', lateEvening), { date_from: '2026-11-30', date_to: '2026-11-30' });
});

test('report ranges count back from the local date', () => {
  assert.deepEqual(rangeFor('week', earlyMorning), { date_from: '2026-11-24', date_to: '2026-11-30' });
  assert.deepEqual(rangeFor('month', earlyMorning), { date_from: '2026-11-01', date_to: '2026-11-30' });
  assert.deepEqual(rangeFor('all', earlyMorning), {});
});

const refillable = {
  can_dispense: true,
  refill_request: null,
  is_complete: true,
  refills_remaining: 1,
};

test('a refill period that ended yesterday is refused first thing in the morning', () => {
  const res = canRequestRefill(refillable, { refill_until: '2026-11-29' }, earlyMorning);
  assert.equal(res.can, false);
  assert.match(res.reason, /ended on 2026-11-29/);
});

test('a refill period ending today is still open', () => {
  assert.equal(canRequestRefill(refillable, { refill_until: '2026-11-30' }, lateEvening).can, true);
});

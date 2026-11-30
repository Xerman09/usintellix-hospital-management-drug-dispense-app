import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fefoPlan,
  validateLine,
  validateDraft,
  buildDispenseBody,
  initialEntries,
  mapServerErrors,
  round3,
} from '../src/api/dispenseDraft.js';
import { payability, validatePayment, buildPaymentBody, slipTotals, PAYABLE } from '../src/api/payment.js';
import { checkability, isDistinctChecker, allPointsTicked, CHECK_POINTS, CHECK_ROUTE } from '../src/api/secondCheck.js';

const lots = [
  { id: 2, warehouse_id: 1, expires_date: '2027-06-01', quantity: 5, lot_number: 'B' },
  { id: 1, warehouse_id: 1, expires_date: '2027-03-01', quantity: 4, lot_number: 'A' },
  { id: 3, warehouse_id: 2, expires_date: '2027-01-01', quantity: 100, lot_number: 'C' },
];
const item = {
  id: 10, drug_id: 99, can_dispense: true, can_give_now: true, is_complete: false,
  remaining_quantity: 8, prescribed_quantity: 8, refills_remaining: 1, unit_price: 2.5, lots,
};

test('FEFO takes the earliest expiry first, at the chosen location only', () => {
  const plan = fefoPlan(item, 1, 6);
  assert.deepEqual(plan.takes.map((t) => [t.lot_id, t.quantity]), [[1, 4], [2, 2]]);
  assert.equal(plan.shortfall, 0);
  assert.equal(plan.spansLots, true);
  assert.equal(fefoPlan(item, 1, 20).shortfall, 11);
  assert.equal(fefoPlan(item, 1, 3, 2).takes[0].lot_id, 2);
  assert.equal(round3(0.1 + 0.2), 0.3);
});

test('a line is refused when over the allowance, short of stock or not dispensable', () => {
  assert.equal(validateLine(item, { include: true, quantity: '4' }, 1), null);
  assert.match(validateLine(item, { include: true, quantity: '9' }, 1), /Only 8/);
  assert.match(validateLine(item, { include: true, quantity: '0' }, 1), /Enter how much/);
  assert.match(validateLine({ ...item, remaining_quantity: 50 }, { include: true, quantity: '20' }, 1), /usable at this location/);
  assert.match(validateLine({ ...item, can_dispense: false }, { include: true, quantity: '1' }, 1), /Drug Catalog/);
  assert.match(validateLine({ ...item, is_complete: true }, { include: true, quantity: '1' }, 1), /refill/);
});

test('the draft needs a location, a quantity, and discount details', () => {
  const detail = { prescription: { id: 5, items: [item] }, patient: { id: 3, age: 45 } };
  assert.ok(validateDraft({ detail, warehouseId: null, entries: {} }).errors.warehouse_id);
  assert.ok(validateDraft({ detail, warehouseId: 1, entries: {} }).errors.items);

  const entries = { 10: { include: true, quantity: '4' } };
  assert.equal(validateDraft({ detail, warehouseId: 1, entries }).ok, true);
  assert.ok(validateDraft({ detail, warehouseId: 1, entries, discount: { type: 'senior', id_no: '' } }).errors.discount_id_no);
  assert.ok(validateDraft({ detail, warehouseId: 1, entries, discount: { type: 'senior', id_no: 'S1' } }).errors.discount_type);
  assert.ok(validateDraft({ detail, warehouseId: 1, entries, discount: { type: 'other', rate: 150, reason: 'x' } }).errors.discount_rate);
  assert.equal(validateDraft({ detail, warehouseId: 1, entries }).estimatedGross, 10);
});

test('the dispense body sends only included lines, as numbers', () => {
  const detail = { prescription: { id: '5', items: [item, { ...item, id: 11 }] } };
  const body = buildDispenseBody({
    detail, warehouseId: '1', notes: '  ok  ',
    entries: { 10: { include: true, quantity: '2.0004', lot_id: '1' }, 11: { include: false, quantity: '3' } },
    discount: { type: 'pwd', id_no: ' P-9 ' },
  });
  assert.deepEqual(body, {
    prescription_id: 5, warehouse_id: 1, notes: 'ok', discount_type: 'pwd', discount_id_no: 'P-9',
    items: [{ prescription_item_id: 10, quantity: 2, lot_id: 1 }],
  });
});

test('initial entries pre-fill what is owed, capped by stock; server errors map to lines', () => {
  assert.deepEqual(initialEntries([item], 1)[10], { include: true, quantity: '8', lot_id: null, refill: false });
  assert.equal(initialEntries([{ ...item, remaining_quantity: 50 }], 1)[10].quantity, '9');
  assert.deepEqual(mapServerErrors({ 'items.10': 'short', warehouse_id: 'bad' }), {
    lineErrors: { 10: 'short' }, formErrors: { warehouse_id: 'bad' },
  });
});

test('payment: only a completed, checked dispensing with a balance can be paid', () => {
  const entry = { status: 'completed', check_status: 'not_required', net_amount: 100, paid_amount: 40 };
  assert.equal(payability(entry).state, PAYABLE.OK);
  assert.equal(payability(entry).balance, 60);
  assert.equal(payability({ ...entry, status: 'voided' }).state, PAYABLE.VOIDED);
  assert.equal(payability({ ...entry, check_status: 'awaiting' }).state, PAYABLE.AWAITING_CHECK);
  assert.equal(payability({ ...entry, paid_amount: 100 }).state, PAYABLE.SETTLED);

  assert.equal(validatePayment({ amount: '60', method: 'Cash' }, entry, ['Cash']).ok, true);
  assert.ok(validatePayment({ amount: '61', method: 'Cash' }, entry, ['Cash']).errors.amount);
  assert.ok(validatePayment({ amount: '10', method: 'cash' }, entry, ['Cash']).errors.method);
  assert.deepEqual(buildPaymentBody({ amount: '10.005', method: 'Cash', reference: ' R1 ' }), { amount: 10.01, method: 'Cash', reference: 'R1' });
});

test('a voided slip that was paid shows a refund, not "settled"', () => {
  const t = slipTotals({ status: 'voided', net_amount: 0, paid_amount: 50, balance: -50 });
  assert.equal(t.refundDue, 50);
  assert.equal(t.settled, false);
  assert.equal(t.voided, true);
});

test('second check: only awaiting dispensings, and never by the preparer', () => {
  assert.equal(checkability({ status: 'completed', check_status: 'checked' }).checkable, false);
  assert.equal(checkability({ status: 'voided', check_status: 'awaiting' }).checkable, false);
  assert.equal(checkability({ status: 'completed', check_status: 'awaiting', can_check: true }).route, CHECK_ROUTE.SELF);
  assert.equal(checkability({ status: 'completed', check_status: 'awaiting', can_check: false }).route, CHECK_ROUTE.SECOND_USER);

  const preparer = { id: 1, username: 'rx1' };
  assert.equal(isDistinctChecker({ id: 1, username: 'rx1' }, preparer, { prepared_by_viewer: true }).ok, false);
  assert.equal(isDistinctChecker({ id: 2, username: 'rx2' }, preparer, { prepared_by_viewer: true }).ok, true);

  const all = Object.fromEntries(CHECK_POINTS.map((p) => [p.key, true]));
  assert.equal(allPointsTicked(all), true);
  assert.equal(allPointsTicked({ ...all, lot: false }), false);
});

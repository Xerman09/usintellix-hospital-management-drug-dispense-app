// Phase 13 -- the shelf-side inventory rules. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGs1, barcodeCandidates, isValidDate, toQuantity,
  receiveErrors, receiveBody,
  countLine, countProgress, countSaveBody, foundLineErrors, fromServer,
  transferReceive, transferLineErrors, sentLots,
  expiryTone, expiryLabel, canRelease, nextRecallStatuses, recallNeedsNote,
  firstServerError,
} from '../src/api/inventoryViews.js';

const GS = '\u001d';
const TODAY = '2026-11-30';

/* ------------------------------------------------------------------ GS1 */

test('GS1 raw DataMatrix with FNC1 separators', () => {
  const r = parseGs1(`]d201095011015300031727053110ABC123${GS}21SER9`);
  assert.equal(r.gtin, '09501101530003');
  assert.equal(r.expires_date, '2027-05-31');
  assert.equal(r.lot_number, 'ABC123');
  assert.equal(r.serial, 'SER9');
});

test('GS1 bracketed human-readable form', () => {
  const r = parseGs1('(01)09501101530003(17)280229(10)LOT-7');
  assert.equal(r.gtin, '09501101530003');
  assert.equal(r.expires_date, '2028-02-29');
  assert.equal(r.lot_number, 'LOT-7');
});

test('GS1 day 00 means the last day of the month', () => {
  assert.equal(parseGs1('(01)09501101530003(17)270200(10)X').expires_date, '2027-02-28');
  assert.equal(parseGs1('(01)09501101530003(17)280200(10)X').expires_date, '2028-02-29');
});

test('GS1 without a symbology prefix still parses when it starts with a GTIN', () => {
  const r = parseGs1('010950110153000317270531' + '10B77');
  assert.equal(r.lot_number, 'B77');
  assert.equal(r.expires_date, '2027-05-31');
});

test('GS1 lot as the last field runs to the end of the code', () => {
  assert.equal(parseGs1(']C10109501101530003' + '10LASTLOT').lot_number, 'LASTLOT');
});

test('a plain lot number or EAN is NOT read as GS1', () => {
  assert.equal(parseGs1('10ABC'), null, 'a lot that starts with 10 must not become AI 10');
  assert.equal(parseGs1('4806502170034'), null);
  assert.equal(parseGs1('DEV-RECALL-001'), null);
  assert.equal(parseGs1(''), null);
  assert.equal(parseGs1(null), null);
});

test('GS1 with an impossible expiry gives no expiry rather than a wrong one', () => {
  assert.equal(parseGs1('(01)09501101530003(17)271340(10)X').expires_date, null);
});

test('GTIN-14 also tries the EAN-13 the catalog usually stores', () => {
  assert.deepEqual(barcodeCandidates('04806502170034'), ['04806502170034', '4806502170034']);
  assert.deepEqual(barcodeCandidates('14806502170031'), ['14806502170031']);
  assert.deepEqual(barcodeCandidates(null), []);
});

/* ------------------------------------------------------------ dates, qty */

test('isValidDate rejects shape-valid impossible dates', () => {
  assert.equal(isValidDate('2026-02-28'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026-2-3'), false);
  assert.equal(isValidDate(''), false);
});

test('toQuantity rounds to the database 3 decimals and refuses junk', () => {
  assert.equal(toQuantity('12.34567'), 12.346);
  assert.equal(toQuantity(''), null);
  assert.equal(toQuantity('abc'), null);
  assert.equal(toQuantity('0'), 0);
});

/* ------------------------------------------------------------- receiving */

const tablet = { product_type: 'Drug', is_active: 1, allow_inventory: 1 };
const supply = { product_type: 'Supply', is_active: 1, allow_inventory: 1 };
const good = { drug_id: 5, warehouse_id: 2, lot_number: 'L1', expires_date: '2027-06-01', quantity: '100', received_date: '', unit_cost: '' };

test('a complete receipt has no errors', () => {
  assert.deepEqual(receiveErrors(good, tablet, TODAY), {});
});

test('medicines need a lot and an expiry; supplies do not', () => {
  const e = receiveErrors({ ...good, lot_number: '', expires_date: '' }, tablet, TODAY);
  assert.ok(e.lot_number && e.expires_date);
  assert.deepEqual(receiveErrors({ ...good, lot_number: '', expires_date: '' }, supply, TODAY), {});
});

test('expired or expiring-today stock is refused at the door', () => {
  assert.ok(receiveErrors({ ...good, expires_date: TODAY }, tablet, TODAY).expires_date);
  assert.ok(receiveErrors({ ...good, expires_date: '2026-01-01' }, tablet, TODAY).expires_date);
});

test('receipt quantity, location, dates and cost are checked', () => {
  const e = receiveErrors({ ...good, quantity: '0', warehouse_id: null, received_date: '2026-12-01', unit_cost: '-1' }, tablet, TODAY);
  assert.ok(e.quantity && e.warehouse_id && e.received_date && e.unit_cost);
});

test('no drug chosen stops at that one message', () => {
  assert.deepEqual(Object.keys(receiveErrors({ ...good, drug_id: null }, null, TODAY)), ['drug_id']);
});

test('inactive or untracked drugs are refused', () => {
  assert.ok(receiveErrors(good, { ...tablet, is_active: 0 }, TODAY).drug_id);
  assert.ok(receiveErrors(good, { ...tablet, allow_inventory: 0 }, TODAY).drug_id);
});

test('receive body: numbers as numbers, empties left out, always in dispensing units', () => {
  const b = receiveBody({ ...good, supplier_id: '3', invoice_number: ' INV-1 ', unit_cost: '12.5', notes: '' });
  assert.deepEqual(b, {
    drug_id: 5, warehouse_id: 2, lot_number: 'L1', expires_date: '2027-06-01', quantity: 100,
    quantity_in: 'unit', supplier_id: 3, invoice_number: 'INV-1', unit_cost: 12.5,
  });
});

/* ---------------------------------------------------------------- counts */

const REASONS = [
  { value: 'counting_error', label: 'Counting error', gain: true, loss: true },
  { value: 'loss', label: 'Loss', gain: false, loss: true },
  { value: 'found', label: 'Found', gain: true, loss: false },
  { value: 'other', label: 'Other', gain: true, loss: true },
];

test('a matching count needs no reason', () => {
  const l = countLine(10, { counted: '10' }, REASONS, true);
  assert.equal(l.needsReason, false);
  assert.equal(l.error, null);
});

test('a difference needs a reason that fits its direction', () => {
  assert.equal(countLine(10, { counted: '8' }, REASONS, true).error, 'Give a reason for the difference.');
  assert.match(countLine(10, { counted: '8', reason: 'found' }, REASONS, true).error, /loss/);
  assert.match(countLine(10, { counted: '12', reason: 'loss' }, REASONS, true).error, /gain/);
  assert.equal(countLine(10, { counted: '8', reason: 'loss' }, REASONS, true).error, null);
});

test('only reasons for the right direction are offered', () => {
  assert.deepEqual(countLine(10, { counted: '8' }, REASONS).allowedReasons.map((r) => r.value), ['counting_error', 'loss', 'other']);
  assert.deepEqual(countLine(10, { counted: '12' }, REASONS).allowedReasons.map((r) => r.value), ['counting_error', 'found', 'other']);
});

test('"other" needs a note on submit, not on a draft save', () => {
  assert.equal(countLine(10, { counted: '8', reason: 'other' }, REASONS, true).error, 'Explain the difference.');
  assert.equal(countLine(10, { counted: '8', reason: 'other' }, REASONS, false).error, null);
});

test('uncounted lines block a submit but not a save; negatives never pass', () => {
  assert.match(countLine(10, { counted: '' }, REASONS, true).error, /quantity counted/);
  assert.equal(countLine(10, { counted: '' }, REASONS, false).error, null);
  assert.equal(countLine(10, { counted: '-1' }, REASONS, false).error, 'Enter 0 or more.');
});

test('tiny float noise is not a difference', () => {
  assert.equal(countLine(0.3, { counted: String(0.1 + 0.2) }, REASONS, true).needsReason, false);
});

test('count progress over a sheet', () => {
  const items = [
    { id: 1, system_quantity: 5, counted_quantity: 5 },
    { id: 2, system_quantity: 5, counted_quantity: null },
    { id: 3, system_quantity: 5, counted_quantity: null },
  ];
  const p = countProgress(items, { 2: { counted: '4', reason: '', notes: '' } }, REASONS, true);
  assert.deepEqual(p, { total: 3, counted: 2, remaining: 1, differences: 1, problems: 2 });
});

const SHEET = [
  { id: 1, drug_id: 9, lot_number: 'A', system_quantity: 5, counted_quantity: 5, is_added: false },
  { id: 2, drug_id: 9, lot_number: 'B', system_quantity: 5, counted_quantity: null, is_added: false },
  { id: 3, drug_id: 7, lot_number: 'F1', expires_date: '2027-01-31 00:00:00', system_quantity: 0, counted_quantity: 4, reason: 'found', notes: 'back shelf', is_added: true },
];

test('count save sends only touched sheet lines', () => {
  const body = countSaveBody(44, SHEET, { 2: { counted: '3', reason: 'loss', notes: '' } }, false);
  assert.deepEqual(body.items, [{ id: 2, counted_quantity: 3, reason: 'loss', notes: '' }]);
  assert.equal(body.submit, false);
});

test('count save ALWAYS re-sends existing found-stock lines (the server replaces them)', () => {
  const body = countSaveBody(44, SHEET, {}, false);
  assert.deepEqual(body.added, [
    { drug_id: 7, lot_number: 'F1', expires_date: '2027-01-31', counted_quantity: 4, reason: 'found', notes: 'back shelf' },
  ]);
});

test('count save applies edits to found lines and appends new ones', () => {
  const body = countSaveBody(44, SHEET, { 3: { counted: '6', reason: 'found', notes: '' } }, true, [
    { drug_id: '8', lot_number: ' N1 ', expires_date: '2028-01-01', counted: '2', reason: 'found', notes: '' },
  ]);
  assert.equal(body.added.length, 2);
  assert.equal(body.added[0].counted_quantity, 6);
  assert.deepEqual(body.added[1], { drug_id: 8, lot_number: 'N1', expires_date: '2028-01-01', counted_quantity: 2, reason: 'found', notes: '' });
  assert.equal(body.submit, true);
});

test('fromServer turns a server line into editor state', () => {
  assert.deepEqual(fromServer({ counted_quantity: null }), { counted: '', reason: '', notes: '' });
  assert.deepEqual(fromServer({ counted_quantity: 0, reason: 'loss', notes: 'x' }), { counted: '0', reason: 'loss', notes: 'x' });
});

test('found stock: lot, expiry, quantity, a gain reason, and not a lot already on the sheet', () => {
  const drug = { product_type: 'Drug' };
  assert.deepEqual(foundLineErrors({ drug_id: 7, lot_number: 'Z', expires_date: '2027-01-01', counted: '2', reason: 'found' }, drug, REASONS, SHEET), {});
  const e = foundLineErrors({ drug_id: 9, lot_number: 'a', expires_date: '', counted: '0', reason: 'loss' }, drug, REASONS, SHEET);
  assert.ok(e.lot_number && e.expires_date && e.counted && e.reason);
});

/* ------------------------------------------------------------- transfers */

const SENT = [
  { id: 11, quantity_sent: 10 },
  { id: 12, quantity_sent: 4 },
];

test('a transfer that arrived in full sends no lot lines', () => {
  const r = transferReceive(SENT, {});
  assert.deepEqual(r, { ok: true, errors: {}, lots: [], shortLines: 0 });
});

test('a short lot needs a reason; "other" needs notes', () => {
  assert.equal(transferReceive(SENT, { 11: { received: '8' } }).errors[11], 'Say why it did not all arrive.');
  assert.equal(transferReceive(SENT, { 11: { received: '8', reason: 'other' } }).errors[11], 'Explain what happened.');
  const ok = transferReceive(SENT, { 11: { received: '8', reason: 'breakage' } });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.lots, [{ id: 11, quantity_received: 8, short_reason: 'breakage', short_notes: '' }]);
  assert.equal(ok.shortLines, 1);
});

test('more than was sent, or a negative, is refused', () => {
  assert.match(transferReceive(SENT, { 12: { received: '5' } }).errors[12], /More than the 4 sent/);
  assert.equal(transferReceive(SENT, { 12: { received: '-1' } }).errors[12], 'Enter 0 or more.');
});

test('sentLots flattens every lot that left, with its line name', () => {
  const lots = sentLots({ items: [{ drug_name: 'A', unit_name: 'tab', lots: [{ id: 1 }, { id: 2 }] }, { drug_name: 'B', lots: [] }] });
  assert.deepEqual(lots.map((l) => [l.id, l.drug_name]), [[1, 'A'], [2, 'A']]);
});

test('transfer lines: locations differ, quantities positive and within stock', () => {
  assert.deepEqual(transferLineErrors([{ drug_id: 1, quantity: 2, available: 5 }], { fromId: 1, toId: 2 }), {});
  const e = transferLineErrors([{ drug_id: 1, quantity: 9, available: 5 }, { drug_id: null, quantity: 1 }], { fromId: 1, toId: 1 });
  assert.ok(e.to && e['items.0'] && e['items.1']);
  assert.ok(transferLineErrors([], { fromId: 1, toId: 2 }).items);
});

/* ------------------------------------------------- quarantine & recalls */

test('expiry tone prefers the server bucket, else works it out', () => {
  assert.equal(expiryTone({ urgency: 'critical', days_until_expiry: 90 }), 'critical');
  assert.equal(expiryTone({ days_until_expiry: -1 }), 'expired');
  assert.equal(expiryTone({ days_until_expiry: 12 }), 'critical');
  assert.equal(expiryTone({ days_until_expiry: 45 }), 'warning');
});

test('expiry labels', () => {
  assert.equal(expiryLabel(-3), 'expired 3d ago');
  assert.equal(expiryLabel(0), 'expires today');
  assert.equal(expiryLabel(20), '20d left');
  assert.equal(expiryLabel(999), 'no expiry');
});

test('an expired lot can never be released from the tablet', () => {
  assert.equal(canRelease({ urgency: 'expired', days_until_expiry: -2 }), false);
  assert.equal(canRelease({ days_until_expiry: -2 }), false);
  assert.equal(canRelease({ urgency: 'critical', days_until_expiry: 10 }), true);
  assert.equal(canRelease(null), false);
});

test('recalls only move forward, and closing needs a note', () => {
  assert.deepEqual(nextRecallStatuses('active'), ['quarantined', 'returned_to_supplier', 'closed']);
  assert.deepEqual(nextRecallStatuses('quarantined'), ['returned_to_supplier', 'closed']);
  assert.deepEqual(nextRecallStatuses('returned_to_supplier'), ['closed']);
  assert.deepEqual(nextRecallStatuses('closed'), []);
  assert.equal(recallNeedsNote('closed'), true);
  assert.equal(recallNeedsNote('quarantined'), false);
});

test('firstServerError picks the first field message', () => {
  assert.equal(firstServerError({ serverErrors: { expires_date: 'Lot L1 is already on file here with expiry 2027-01-01.' } }), 'Lot L1 is already on file here with expiry 2027-01-01.');
  assert.equal(firstServerError({ serverErrors: null }), null);
  assert.equal(firstServerError(null), null);
});

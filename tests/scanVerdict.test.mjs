import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SEVERITY,
  verdictForRx,
  verdictForPatient,
  verdictForLot,
  dispenseGate,
  isBlocking,
} from '../src/api/scanVerdict.js';

const ok = (data) => ({ ok: true, data });

test('a failed request is always a STOP, never a pass', () => {
  for (const fn of [verdictForRx, verdictForPatient, verdictForLot]) {
    assert.equal(fn(null).severity, SEVERITY.STOP);
    assert.equal(fn({ ok: false, message: 'timeout' }).severity, SEVERITY.STOP);
  }
});

test('rx: unknown stops, cancelled and closed warn, active passes', () => {
  assert.equal(verdictForRx(ok({ found: false })).severity, SEVERITY.STOP);
  assert.equal(verdictForRx(ok({ found: true, prescription: { id: 1, rx_number: 'RX-1', status: 'cancelled' } })).severity, SEVERITY.WARN);
  assert.equal(verdictForRx(ok({ found: true, prescription: { id: 1, rx_number: 'RX-1', dispense_status: 'closed' } })).severity, SEVERITY.WARN);
  const pass = verdictForRx(ok({ found: true, prescription: { id: 7, rx_number: 'RX-7', status: 'active' } }));
  assert.equal(pass.severity, SEVERITY.OK);
  assert.equal(pass.prescriptionId, 7);
});

test('patient: wrong patient stops, no expectation only warns, a match passes', () => {
  const patient = { id: 3, name: 'A B', patient_no: 'PAT-000003' };
  assert.equal(verdictForPatient(ok({ found: false })).severity, SEVERITY.STOP);
  assert.equal(verdictForPatient(ok({ found: true, patient, matches_expected: false }), 'C D').severity, SEVERITY.STOP);
  assert.equal(verdictForPatient(ok({ found: true, patient, matches_expected: null })).severity, SEVERITY.WARN);
  assert.equal(verdictForPatient(ok({ found: true, patient, matches_expected: true })).severity, SEVERITY.OK);
});

test('lot: wrong medicine, unusable stock, no stock and a different pinned lot all stop', () => {
  assert.equal(verdictForLot(ok({ found: true, matches_expected: false, drugs: [{ name: 'X' }] })).severity, SEVERITY.STOP);
  assert.equal(verdictForLot(ok({ found: true, lots: [{ id: 1, is_dispensable: false, blocked_reason: 'expired' }] })).severity, SEVERITY.STOP);
  assert.equal(verdictForLot(ok({ found: true, lots: [] })).severity, SEVERITY.STOP);

  const lots = [{ id: 1, lot_number: 'L1', is_dispensable: true }, { id: 2, lot_number: 'L2', is_dispensable: true }];
  assert.equal(verdictForLot(ok({ found: true, lots }), { expectedLotId: 9 }).severity, SEVERITY.STOP);
  assert.equal(verdictForLot(ok({ found: true, lots }), { expectedLotId: 2 }).severity, SEVERITY.OK);
  assert.equal(verdictForLot(ok({ found: true, lots, drugs: [{ name: 'Y' }] })).severity, SEVERITY.OK);
});

test('dispense gate: a blocking scan or a missing patient confirmation stops dispensing', () => {
  const stop = { severity: SEVERITY.STOP, title: 'Wrong medicine' };
  const pass = { severity: SEVERITY.OK };
  const warn = { severity: SEVERITY.WARN };

  assert.equal(dispenseGate({ lineScans: { 1: stop }, patientScan: pass, requirePatientScan: true, expectedPatientId: 3 }).allowed, false);
  assert.equal(dispenseGate({ patientScan: stop }).allowed, false);
  assert.equal(dispenseGate({ requirePatientScan: true, expectedPatientId: null, patientScan: pass }).allowed, false);
  assert.equal(dispenseGate({ requirePatientScan: true, expectedPatientId: 3, patientScan: warn }).allowed, false);
  assert.equal(dispenseGate({ requirePatientScan: true, expectedPatientId: 3, patientScan: pass }).allowed, true);
  assert.equal(dispenseGate({ requirePatientScan: false }).allowed, true);
  assert.equal(isBlocking(stop), true);
  assert.equal(isBlocking(warn), false);
});

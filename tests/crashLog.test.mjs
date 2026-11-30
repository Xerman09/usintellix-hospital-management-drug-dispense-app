import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact, makeEntry, appendEntry, MAX_ENTRIES } from '../src/api/crashLog.js';

test('identifiers are masked but keep their shape', () => {
  assert.equal(redact('patient PAT-000123 failed'), 'patient PAT-•••• failed');
  assert.equal(redact('PAT-2026-000123'), 'PAT-••••');
  assert.equal(redact('RX-2026-00001 and RX-12345 and RXV-20261130-1234'), 'RX-•••• and RX-•••• and RX-••••');
  assert.equal(redact('DSP-2026-000045'), 'DSP-••••');
  assert.equal(redact('mail juan.dc@example.com'), 'mail ••••@••••');
  assert.equal(redact('Cookie PHPSESSID=abc123; path=/'), 'Cookie PHPSESSID=••••; path=/');
  assert.equal(redact('PHPSESSID%3Dabc123'), 'PHPSESSID=••••');
});

test('BUG-020: spaced phone numbers are masked', () => {
  assert.equal(redact('call 0917 123 4567'), 'call ••••');
  assert.equal(redact('call +63 917 123 4567'), 'call ••••');
  assert.equal(redact('tel (02) 8123-4567'), 'tel ••••');
  assert.equal(redact('id 09171234567'), 'id ••••');
});

test('BUG-020: names are masked, including surname particles and accents', () => {
  assert.equal(redact('Patient Juan Dela Cruz allergy to penicillin'), '•••• •••• allergy to penicillin');
  assert.equal(redact('for Maria de los Santos'), 'for •••• ••••');
  assert.equal(redact('José Rizal'), '•••• ••••');
  assert.equal(redact('for María Clara Ñuñez.'), 'for •••• ••••.');
});

test('ordinary error text is left readable', () => {
  const msg = "TypeError: Cannot read properties of undefined (reading 'lots')";
  assert.equal(redact(msg), msg);
  assert.equal(redact('Network request failed'), 'Network request failed');
  assert.equal(redact('at DispenseSheet (index.bundle:1:2)'), 'at DispenseSheet (index.bundle:1:2)');
  assert.equal(redact('expires 2026-11-30'), 'expires 2026-11-30');
});

test('entries are redacted and the log is capped', () => {
  const e = makeEntry(new Error('Wrong patient Ana Reyes PAT-000009'), { where: 'dispense', at: 1 });
  assert.equal(e.message, 'Wrong patient •••• •••• PAT-••••');
  assert.equal(e.where, 'dispense');

  let list = [];
  for (let i = 0; i < MAX_ENTRIES + 5; i++) list = appendEntry(list, { id: i });
  assert.equal(list.length, MAX_ENTRIES);
  assert.equal(list[0].id, MAX_ENTRIES + 4);
});

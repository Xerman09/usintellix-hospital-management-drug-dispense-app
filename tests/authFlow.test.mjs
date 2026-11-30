import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEP, nextStepFor, stepForUser, lockoutRemaining } from '../src/api/authFlow.js';

const fail = (payload, extra = {}) => ({ ok: false, errorKind: 'auth', message: payload.message || 'no', payload, data: null, ...extra });
const pass = (data) => ({ ok: true, errorKind: null, message: '', payload: { success: true, data }, data });

test('transport and server failures are retryable errors, not credential problems', () => {
  for (const kind of ['network', 'timeout', 'server', 'malformed']) {
    const step = nextStepFor({ ok: false, errorKind: kind, message: 'x', payload: {} });
    assert.equal(step.step, STEP.ERROR);
    assert.equal(step.retryable, true);
  }
  assert.equal(nextStepFor(null).step, STEP.ERROR);
});

test('top-level login flags pick the step', () => {
  const locked = nextStepFor(fail({ locked: true, remaining_minutes: 12 }));
  assert.equal(locked.step, STEP.LOCKED);
  assert.equal(locked.remainingMinutes, 12);

  const expired = nextStepFor(fail({ password_expired: true, user_id: 5, username: 'rx1', days_old: 91 }));
  assert.equal(expired.step, STEP.EXPIRED);
  assert.equal(expired.userId, 5);

  const breached = nextStepFor(fail({ password_breached: true, user_id: 5, breach_count: 3 }));
  assert.equal(breached.step, STEP.BREACHED);
  assert.equal(breached.breachCount, 3);

  const wrong = nextStepFor(fail({ message: 'Invalid username or password.' }));
  assert.equal(wrong.step, STEP.ERROR);
  assert.equal(wrong.retryable, undefined);
});

test('the backend rate limit (429) is shown as an error with its message', () => {
  const step = nextStepFor({ ok: false, errorKind: 'invalid', httpStatus: 429, message: 'Too many failed sign-ins from this device.', payload: { rate_limited: true } });
  assert.equal(step.step, STEP.ERROR);
  assert.match(step.message, /Too many/);
});

test('2FA: the code is only surfaced when the server says it is in dev mode', () => {
  const twofa = nextStepFor(pass({ requires_2fa: true, destination: 'r***@x', dev_mode: true, dev_code: '123456' }));
  assert.equal(twofa.step, STEP.TWO_FACTOR);
  assert.equal(twofa.devCode, '123456');
  assert.equal(nextStepFor(pass({ requires_2fa: true, dev_code: '123456' })).devCode, null);
});

test('role gate: patients go to their app, other non-pharmacy roles are refused', () => {
  assert.equal(stepForUser({ role: 'patient' }).step, STEP.WRONG_APP);
  assert.equal(stepForUser({ role: 'receptionist' }).step, STEP.FORBIDDEN);
  assert.equal(stepForUser({ role: 'doctor' }).step, STEP.FORBIDDEN);
  assert.equal(stepForUser({ role: 'pharmacist' }).step, STEP.AUTHENTICATED);
  assert.equal(stepForUser({ role: 'admin' }).step, STEP.AUTHENTICATED);
  assert.equal(stepForUser(null).step, STEP.ERROR);
});

test('the role is checked before a forced password change', () => {
  assert.equal(stepForUser({ role: 'nurse', must_change_password: true }).step, STEP.FORBIDDEN);
  assert.equal(stepForUser({ role: 'pharmacist', must_change_password: true }).step, STEP.FIRST_LOGIN);
});

test('lockout countdown never goes below zero', () => {
  assert.equal(lockoutRemaining({ remainingMinutes: 30 }, 0), 30);
  assert.equal(lockoutRemaining({ remainingMinutes: 30 }, 29.5 * 60000), 1);
  assert.equal(lockoutRemaining({ remainingMinutes: 1 }, 5 * 60000), 0);
});

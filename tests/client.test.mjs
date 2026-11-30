import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * BUG-028: apiRequest's timeout covers the body, and the caller's abort
 * listener is removed afterwards.
 *
 * client.js imports expo-secure-store and the config (react-native,
 * expo-constants), so it is transformed with Babel and its imports are
 * swapped for small stubs before it is loaded.
 */
const require = createRequire(import.meta.url);
const babel = require('@babel/core');

async function loadClient({ timeoutMs = 50 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'client-test-'));
  writeFileSync(join(dir, 'secure-store.mjs'),
    'export const getItemAsync = async () => null; export const setItemAsync = async () => {}; export const deleteItemAsync = async () => {};');
  writeFileSync(join(dir, 'config.mjs'),
    `export const CONFIG = { BASE_URL: 'http://api.test', REQUEST_TIMEOUT_MS: ${timeoutMs}, VERSION: 'test' };`);

  const src = readFileSync(new URL('../src/api/client.js', import.meta.url), 'utf8')
    .replace("from 'expo-secure-store'", `from '${pathToFileURL(join(dir, 'secure-store.mjs'))}'`)
    .replace("from '../constants/config'", `from '${pathToFileURL(join(dir, 'config.mjs'))}'`);
  const { code } = babel.transformSync(src, { babelrc: false, configFile: false, filename: 'client.js' });
  writeFileSync(join(dir, 'client.mjs'), code);
  const mod = await import(pathToFileURL(join(dir, 'client.mjs')));
  return { mod, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function response({ status = 200, text }) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text,
  };
}

test('a body that never finishes reading comes back as a timeout, not a hang', async () => {
  const { mod, cleanup } = await loadClient({ timeoutMs: 30 });
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, { signal }) => response({
    text: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
  });
  try {
    const res = await mod.apiRequest('/dispensing');
    assert.equal(res.ok, false);
    assert.equal(res.errorKind, 'timeout');
    assert.equal(res.httpStatus, 200);
    assert.match(res.message, /did not arrive in full/);
  } finally {
    globalThis.fetch = original;
    cleanup();
  }
});

test('the caller abort listener is removed once the request is done', async () => {
  const { mod, cleanup } = await loadClient();
  const original = globalThis.fetch;
  globalThis.fetch = async () => response({ text: async () => JSON.stringify({ success: true, data: { a: 1 } }) });
  const controller = new AbortController();
  const add = mock.method(controller.signal, 'addEventListener');
  const remove = mock.method(controller.signal, 'removeEventListener');
  try {
    const res = await mod.apiRequest('/ping', { signal: controller.signal });
    assert.equal(res.ok, true);
    assert.deepEqual(res.data, { a: 1 });
    assert.equal(add.mock.callCount(), 1);
    assert.equal(remove.mock.callCount(), 1);
    assert.equal(remove.mock.calls[0].arguments[1], add.mock.calls[0].arguments[1]);
  } finally {
    globalThis.fetch = original;
    cleanup();
  }
});

test('a normal JSON failure still maps to the right kind', async () => {
  const { mod, cleanup } = await loadClient();
  const original = globalThis.fetch;
  globalThis.fetch = async () => response({ status: 422, text: async () => JSON.stringify({ success: false, message: 'Nope' }) });
  try {
    const res = await mod.apiRequest('/stock-counts', { method: 'POST', body: {} });
    assert.equal(res.ok, false);
    assert.equal(res.errorKind, 'invalid');
    assert.equal(res.message, 'Nope');
  } finally {
    globalThis.fetch = original;
    cleanup();
  }
});

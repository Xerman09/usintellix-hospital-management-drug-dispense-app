import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const babel = require('@babel/core');

/**
 * BUG-010: EXPO_PUBLIC_API_URL must be inlined into the bundle.
 *
 * Transforms the real config.js the way a production Metro build does and
 * checks the URL ends up as a literal in the output.
 */
test('EXPO_PUBLIC_API_URL is inlined into a production build of config.js', () => {
  const filename = new URL('../src/constants/config.js', import.meta.url);
  const source = readFileSync(filename, 'utf8');

  const previous = { url: process.env.EXPO_PUBLIC_API_URL, env: process.env.NODE_ENV };
  process.env.EXPO_PUBLIC_API_URL = 'https://pharmacy.example.test/api';
  process.env.NODE_ENV = 'production';
  try {
    const out = babel.transformSync(source, {
      filename: filename.pathname,
      babelrc: false,
      configFile: false,
      presets: ['babel-preset-expo'],
      caller: { name: 'metro', platform: 'android', isDev: false, bundler: 'metro' },
    });
    assert.match(out.code, /"https:\/\/pharmacy\.example\.test\/api"/);
    assert.doesNotMatch(out.code, /EXPO_PUBLIC_API_URL/);
  } finally {
    if (previous.url === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = previous.url;
    process.env.NODE_ENV = previous.env;
  }
});

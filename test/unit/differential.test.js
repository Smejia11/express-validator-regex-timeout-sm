// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Differential testing: for many random inputs, the protected evaluation must
// give exactly the same answer as the native regular expression engine.

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  regexTimeout,
  regexTimeoutAsync,
  testWithTimeout,
  createRegexWorkerPool,
} = require('../../lib/index.js');
const { prng } = require('../helpers');

const SEED = 0x5eed2026;
const ALPHABET = ['a', 'b', 'c', 'A', 'Z', '0', '9', '.', '-', '_', '@', ' ', 'ñ', 'é', '😀', '\n'];
const PATTERNS = [
  { source: '[a-z]+' },
  { source: '[A-Z]+|[a-z]+' },
  { source: 'a|b' },
  { source: '(?:ab)*c?' },
  { source: '\\d{1,3}(?:\\.\\d{1,3}){0,3}' },
  { source: '[a-z0-9_.-]+@[a-z0-9-]+(?:\\.[a-z]+)*' },
  { source: '\\p{L}+', flags: 'u' },
  { source: '[^\\n]*', flags: 's' },
  { source: '[abc]{2,4}', flags: 'i' },
  { source: '(?<word>[a-z]+)-\\k<word>' },
];

function randomString(random, maxLength) {
  const length = Math.floor(random() * (maxLength + 1));
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[Math.floor(random() * ALPHABET.length)];
  }
  return out;
}

function cases(count) {
  const random = prng(SEED);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const pattern = PATTERNS[i % PATTERNS.length];
    // Mix fully random strings with strings built from "likely" characters.
    const input = i % 3 === 0 ? 'abc-abc' : randomString(random, 12);
    out.push({ ...pattern, input });
  }
  return out;
}

describe('differential tests against the native engine', () => {
  const pool = createRegexWorkerPool({ size: 2 });
  after(() => pool.close());

  it('testWithTimeout() agrees with RegExp#test (full match and search)', () => {
    for (const { source, flags = '', input } of cases(2000)) {
      const full = new RegExp(`^(?:${source})$`, flags).test(input);
      const search = new RegExp(source, flags).test(input);
      assert.equal(testWithTimeout(source, input, { flags }), full, `${source} / ${JSON.stringify(input)}`);
      assert.equal(
        testWithTimeout(source, input, { flags, fullMatch: false }),
        search,
        `${source} / ${JSON.stringify(input)} (search)`,
      );
    }
  });

  it('regexTimeout() and regexTimeoutAsync() agree with each other and with the native engine', async () => {
    const validators = new Map();
    for (const { source, flags = '' } of PATTERNS) {
      const options = flags === '' ? {} : { flags };
      validators.set(source, {
        sync: regexTimeout(source, options),
        async: regexTimeoutAsync(source, { ...options, pool }),
        native: new RegExp(`^(?:${source})$`, flags),
      });
    }
    const outcome = (fn) => {
      try {
        return fn() === true;
      } catch {
        return false;
      }
    };
    for (const { source, input } of cases(500)) {
      const { sync, async, native } = validators.get(source);
      const expected = native.test(input);
      assert.equal(outcome(() => sync(input)), expected, `sync ${source} / ${JSON.stringify(input)}`);
      const asyncResult = await async(input).then(() => true, () => false);
      assert.equal(asyncResult, expected, `async ${source} / ${JSON.stringify(input)}`);
    }
  });
});

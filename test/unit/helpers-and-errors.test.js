// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  testWithTimeout,
  testWithTimeoutAsync,
  createRegexWorkerPool,
  closeDefaultPool,
  codes,
  RegexTimeoutError,
  RegexPoolError,
  RegexValidationError,
} = require('../../lib/index.js');
const { EVIL_PATTERN, evilInput } = require('../helpers');

describe('testWithTimeout()', () => {
  it('returns true or false', () => {
    assert.equal(testWithTimeout(/[a-z]+/, 'abc'), true);
    assert.equal(testWithTimeout(/[a-z]+/, 'abc1'), false);
    assert.equal(testWithTimeout('[a-z]+', 'ABC', { flags: 'i' }), true);
  });

  it('throws RegexTimeoutError on catastrophic backtracking', () => {
    assert.throws(() => testWithTimeout(EVIL_PATTERN, evilInput(), { timeoutMs: 20 }), (err) => {
      assert.ok(err instanceof RegexTimeoutError);
      assert.equal(err.timeoutMs, 20);
      return true;
    });
  });

  it('requires a string input and valid options', () => {
    assert.throws(() => testWithTimeout(/a/, 1), { name: 'TypeError' });
    assert.throws(() => testWithTimeout(/a/, 'a', { maxLength: 1 }), /Unknown option "maxLength"/);
    assert.throws(() => testWithTimeout(/a/, 'a', { pool: {} }), /Unknown option "pool"/);
  });
});

describe('testWithTimeoutAsync()', () => {
  after(() => closeDefaultPool());

  it('resolves to true or false using the default pool', async () => {
    assert.equal(await testWithTimeoutAsync(/[a-z]+/, 'abc'), true);
    assert.equal(await testWithTimeoutAsync(/[a-z]+/, 'abc1'), false);
  });

  it('accepts a custom pool', async () => {
    const pool = createRegexWorkerPool();
    assert.equal(await testWithTimeoutAsync('x+', 'xxx', { pool }), true);
    assert.equal(pool.stats.workers, 1);
    await pool.close();
  });

  it('rejects with RegexTimeoutError on catastrophic backtracking', async () => {
    await assert.rejects(testWithTimeoutAsync(EVIL_PATTERN, evilInput(), { timeoutMs: 30 }), {
      code: codes.REGEX_TIMEOUT,
    });
  });

  it('returns a rejected promise for invalid arguments', async () => {
    const results = [
      testWithTimeoutAsync(/a/, 1),
      testWithTimeoutAsync(/a/, 'a', { pool: {} }),
      testWithTimeoutAsync(/a/, 'a', { timeoutMs: -5 }),
    ];
    for (const result of results) {
      assert.ok(result instanceof Promise);
      await assert.rejects(result);
    }
  });
});

describe('error classes', () => {
  it('have stable names and codes', () => {
    const timeout = new RegexTimeoutError(10, 5);
    assert.ok(timeout instanceof Error);
    assert.equal(timeout.name, 'RegexTimeoutError');
    assert.equal(timeout.code, 'ERR_REGEX_TIMEOUT');
    assert.equal(timeout.timeoutMs, 10);
    assert.equal(timeout.inputLength, 5);

    const pool = new RegexPoolError(codes.REGEX_QUEUE_FULL, 'full');
    assert.equal(pool.name, 'RegexPoolError');
    assert.equal(pool.code, 'ERR_REGEX_QUEUE_FULL');

    const cause = new Error('root');
    const validation = new RegexValidationError(codes.VALUE_TIMEOUT, 'late', { cause });
    assert.equal(validation.name, 'RegexValidationError');
    assert.equal(validation.cause, cause);
  });

  it('refuse unknown codes', () => {
    assert.throws(() => new RegexPoolError('ERR_SOMETHING', 'x'), { name: 'TypeError' });
    assert.throws(() => new RegexValidationError(codes.REGEX_TIMEOUT, 'x'), { name: 'TypeError' });
  });

  it('do not expose the name as an own enumerable property', () => {
    const err = new RegexTimeoutError(1, 1);
    assert.ok(!Object.keys(err).includes('name'));
  });

  it('use unique, frozen codes', () => {
    const values = Object.values(codes);
    assert.equal(new Set(values).size, values.length);
    assert.ok(Object.isFrozen(codes));
    for (const value of values) {
      assert.match(value, /^ERR_[A-Z_]+$/);
    }
  });
});

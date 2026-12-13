// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  regexTimeoutAsync,
  createRegexWorkerPool,
  closeDefaultPool,
  getDefaultPool,
  codes,
  RegexValidationError,
  RegexTimeoutError,
  RegexPoolError,
} = require('../../lib/index.js');
const { EVIL_PATTERN, evilInput, elapsed, ticksWhile } = require('../helpers');

describe('regexTimeoutAsync() — asynchronous validator', () => {
  const pool = createRegexWorkerPool({ size: 2 });

  after(async () => {
    await pool.close();
    await closeDefaultPool();
  });

  it('resolves to true when the value matches', async () => {
    const validator = regexTimeoutAsync(/[a-z0-9_]{3,16}/, { pool });
    assert.equal(await validator('john_doe'), true);
  });

  it('rejects with a RegexValidationError when the value does not match', async () => {
    const validator = regexTimeoutAsync(/[a-z]+/, { pool });
    await assert.rejects(validator('John!'), (err) => {
      assert.ok(err instanceof RegexValidationError);
      assert.equal(err.code, codes.VALUE_NO_MATCH);
      return true;
    });
  });

  it('returns a rejected promise (never throws synchronously) for invalid values', async () => {
    const validator = regexTimeoutAsync(/a/, { pool, maxLength: 3 });
    const notString = validator(['a']);
    const tooLong = validator('aaaa');
    assert.ok(notString instanceof Promise);
    await assert.rejects(notString, { code: codes.VALUE_NOT_STRING });
    await assert.rejects(tooLong, { code: codes.VALUE_TOO_LONG });
  });

  it('stops a catastrophic regex without blocking the event loop', async () => {
    const validator = regexTimeoutAsync(EVIL_PATTERN, { pool, timeoutMs: 200 });
    const pending = validator(evilInput());
    const ticks = await ticksWhile(pending, 5);
    await assert.rejects(pending, (err) => {
      assert.equal(err.code, codes.VALUE_TIMEOUT);
      assert.ok(err.cause instanceof RegexTimeoutError);
      return true;
    });
    assert.ok(ticks >= 5, `the event loop only ticked ${ticks} times`);
  });

  it('replaces the terminated worker and keeps validating', async () => {
    const validator = regexTimeoutAsync(EVIL_PATTERN, { pool, timeoutMs: 30 });
    await assert.rejects(validator(evilInput()), { code: codes.VALUE_TIMEOUT });
    assert.equal(await validator('aaaa'), true);
  });

  it('calls onTimeout with diagnostics (mode "async")', async () => {
    const calls = [];
    const validator = regexTimeoutAsync(EVIL_PATTERN, {
      pool,
      timeoutMs: 30,
      onTimeout: (info) => calls.push(info),
    });
    await assert.rejects(validator(evilInput(), { location: 'query', path: 'q' }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].mode, 'async');
    assert.equal(calls[0].code, codes.VALUE_TIMEOUT);
    assert.equal(calls[0].location, 'query');
    assert.equal(calls[0].path, 'q');
    assert.equal(calls[0].inputLength, 41);
  });

  it('escapes request-controlled text in path (mode "async")', async () => {
    const calls = [];
    const validator = regexTimeoutAsync(EVIL_PATTERN, {
      pool,
      timeoutMs: 30,
      onTimeout: (info) => calls.push(info),
    });
    await assert.rejects(validator(evilInput(), { location: 'body', path: 'items.a\nFAKE LOG LINE' }));
    assert.equal(calls[0].path, 'items.a\\u000aFAKE LOG LINE');
  });

  it('fails closed when the pool is saturated and reports it with onUnavailable', async () => {
    const tiny = createRegexWorkerPool({ size: 1, maxQueue: 0 });
    const unavailable = [];
    const slow = regexTimeoutAsync(EVIL_PATTERN, { pool: tiny, timeoutMs: 300 });
    const fast = regexTimeoutAsync(/a+/, {
      pool: tiny,
      messages: { unavailable: 'Try again later' },
      onUnavailable: (info) => unavailable.push(info),
    });
    const busy = slow(evilInput());
    await assert.rejects(fast('aaa'), (err) => {
      assert.equal(err.code, codes.VALUE_UNAVAILABLE);
      assert.equal(err.message, 'Try again later');
      assert.ok(err.cause instanceof RegexPoolError);
      assert.equal(err.cause.code, codes.REGEX_QUEUE_FULL);
      return true;
    });
    assert.equal(unavailable.length, 1);
    assert.equal(unavailable[0].code, codes.VALUE_UNAVAILABLE);
    await assert.rejects(busy, { code: codes.VALUE_TIMEOUT });
    await tiny.close();
  });

  it('fails closed when the pool is closed', async () => {
    const closed = createRegexWorkerPool();
    await closed.close();
    const validator = regexTimeoutAsync(/a/, { pool: closed });
    await assert.rejects(validator('a'), (err) => {
      assert.equal(err.code, codes.VALUE_UNAVAILABLE);
      assert.equal(err.cause.code, codes.REGEX_POOL_CLOSED);
      return true;
    });
  });

  it('uses the shared default pool when no pool is given', async () => {
    await closeDefaultPool();
    const validator = regexTimeoutAsync(/\d{4}/);
    assert.equal(await validator('2026'), true);
    assert.equal(getDefaultPool().stats.workers, 1);
    await closeDefaultPool();
    // A new default pool is created on the next use.
    assert.equal(await validator('2027'), true);
  });

  it('runs independent validations in parallel on a pool with several workers', async () => {
    const parallel = createRegexWorkerPool({ size: 2 });
    await parallel.warmup();
    const validator = regexTimeoutAsync(EVIL_PATTERN, { pool: parallel, timeoutMs: 300 });
    const { ms } = await elapsed(() =>
      Promise.allSettled([validator(evilInput()), validator(evilInput())]),
    );
    // Sequential execution would need at least 600 ms.
    assert.ok(ms < 580, `took ${ms} ms`);
    await parallel.close();
  });
});

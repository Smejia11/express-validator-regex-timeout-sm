// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  createRegexWorkerPool,
  RegexWorkerPool,
  codes,
  RegexTimeoutError,
  RegexPoolError,
} = require('../../lib/index.js');
const { kRun } = require('../../lib/pool.js');
const { EVIL_PATTERN, evilInput } = require('../helpers');

const LIB = path.join(__dirname, '..', '..', 'lib', 'index.js');

describe('RegexWorkerPool', () => {
  it('is created by createRegexWorkerPool()', async () => {
    const pool = createRegexWorkerPool({ size: 3 });
    assert.ok(pool instanceof RegexWorkerPool);
    assert.equal(pool.size, 3);
    assert.equal(pool.closed, false);
    assert.deepEqual(pool.stats, { size: 3, workers: 0, busy: 0, queued: 0 });
    await pool.close();
  });

  it('starts workers lazily (nothing runs until the first task)', async () => {
    const pool = createRegexWorkerPool();
    assert.equal(pool.stats.workers, 0);
    assert.equal(await pool.test(/a+/, 'aaa'), true);
    assert.equal(pool.stats.workers, 1);
    await pool.close();
  });

  it('resolves to true or false', async () => {
    const pool = createRegexWorkerPool();
    assert.equal(await pool.test('[0-9]+', '123'), true);
    assert.equal(await pool.test('[0-9]+', '12a'), false);
    assert.equal(await pool.test('[0-9]+', '12a', { fullMatch: false }), true);
    assert.equal(await pool.test('abc', 'ABC', { flags: 'i' }), true);
    await pool.close();
  });

  it('rejects invalid arguments asynchronously', async () => {
    const pool = createRegexWorkerPool();
    await assert.rejects(pool.test(/a/, 42), { name: 'TypeError' });
    await assert.rejects(pool.test(/a/g, 'a'), { name: 'TypeError' });
    await assert.rejects(pool.test('(', 'a'), { name: 'SyntaxError' });
    await assert.rejects(pool.test(/a/, 'a', { timeoutMs: 0 }), { name: 'RangeError' });
    await assert.rejects(pool.test(/a/, 'a', { pool }), /Unknown option "pool"/);
    await pool.close();
  });

  it('terminates the worker on timeout and starts a new one for the next task', async () => {
    const pool = createRegexWorkerPool();
    await assert.rejects(pool.test(EVIL_PATTERN, evilInput(), { timeoutMs: 50 }), (err) => {
      assert.ok(err instanceof RegexTimeoutError);
      assert.equal(err.code, codes.REGEX_TIMEOUT);
      assert.equal(err.timeoutMs, 50);
      assert.equal(err.inputLength, 41);
      return true;
    });
    assert.equal(pool.stats.workers, 0, 'the stuck worker must be gone');
    assert.equal(await pool.test(/ok/, 'ok'), true);
    assert.equal(pool.stats.workers, 1);
    await pool.close();
  });

  it('runs up to `size` tasks at once and queues the rest', async () => {
    const pool = createRegexWorkerPool({ size: 2, maxQueue: 5 });
    const tasks = [1, 2, 3].map(() => pool.test(EVIL_PATTERN, evilInput(), { timeoutMs: 100 }));
    assert.deepEqual(pool.stats, { size: 2, workers: 2, busy: 2, queued: 1 });
    const results = await Promise.allSettled(tasks);
    assert.deepEqual(
      results.map((r) => r.reason.code),
      [codes.REGEX_TIMEOUT, codes.REGEX_TIMEOUT, codes.REGEX_TIMEOUT],
    );
    await pool.close();
  });

  it('rejects at once when the queue is full (maxQueue)', async () => {
    const pool = createRegexWorkerPool({ size: 1, maxQueue: 1 });
    const running = pool.test(EVIL_PATTERN, evilInput(), { timeoutMs: 100 });
    const queued = pool.test(/a/, 'a');
    await assert.rejects(pool.test(/a/, 'a'), (err) => {
      assert.ok(err instanceof RegexPoolError);
      assert.equal(err.code, codes.REGEX_QUEUE_FULL);
      return true;
    });
    await assert.rejects(running, { code: codes.REGEX_TIMEOUT });
    assert.equal(await queued, true);
    await pool.close();
  });

  it('rejects tasks that wait in the queue longer than maxWaitMs', async () => {
    const pool = createRegexWorkerPool({ size: 1, maxWaitMs: 50 });
    const running = pool.test(EVIL_PATTERN, evilInput(), { timeoutMs: 300 });
    const order = [];
    const waiting = pool.test(/a/, 'a').catch((err) => {
      order.push('waiting');
      throw err;
    });
    await assert.rejects(waiting, { code: codes.REGEX_QUEUE_TIMEOUT });
    const settledRunning = running.catch((err) => {
      order.push('running');
      return err;
    });
    assert.equal((await settledRunning).code, codes.REGEX_TIMEOUT);
    assert.deepEqual(order, ['waiting', 'running']);
    await pool.close();
  });

  it('warmup() starts every worker ahead of time', async () => {
    const pool = createRegexWorkerPool({ size: 2 });
    await pool.warmup();
    assert.equal(pool.stats.workers, 2);
    assert.equal(pool.stats.busy, 0);
    await pool.close();
  });

  it('close() rejects running and queued tasks and is idempotent', async () => {
    const pool = createRegexWorkerPool({ size: 1 });
    const running = assert.rejects(pool.test(EVIL_PATTERN, evilInput(), { timeoutMs: 5000 }), {
      code: codes.REGEX_POOL_CLOSED,
    });
    const queued = assert.rejects(pool.test(/a/, 'a'), { code: codes.REGEX_POOL_CLOSED });
    const closing = pool.close();
    assert.equal(pool.close(), closing, 'close() returns the same promise');
    await closing;
    await running;
    await queued;
    await assert.rejects(pool.test(/a/, 'a'), { code: codes.REGEX_POOL_CLOSED });
    await assert.rejects(pool.warmup(), { code: codes.REGEX_POOL_CLOSED });
    assert.equal(pool.closed, true);
    assert.deepEqual(pool.stats, { size: 1, workers: 0, busy: 0, queued: 0 });
  });

  it('reports regex engine errors as ERR_REGEX_EXECUTION_FAILED (defense in depth)', async () => {
    const pool = createRegexWorkerPool();
    // The public API never sends these; call the internal entry point directly
    // to check that the worker validates what it receives.
    await assert.rejects(pool[kRun]('a', 'g', 'a', 1000), (err) => {
      assert.equal(err.code, codes.REGEX_EXECUTION_FAILED);
      assert.match(err.cause.message, /Stateful flags/);
      return true;
    });
    await assert.rejects(pool[kRun]('(', '', 'a', 1000), (err) => {
      assert.equal(err.code, codes.REGEX_EXECUTION_FAILED);
      assert.match(err.cause.message, /SyntaxError/);
      return true;
    });
    assert.equal(await pool.test(/a/, 'a'), true, 'the worker survives bad tasks');
    await pool.close();
  });
});

describe('worker thread', () => {
  it('refuses to run on the main thread', () => {
    assert.throws(() => require('../../lib/worker.js'), /must be run as a worker thread/);
  });
});

describe('process lifecycle', () => {
  function runScript(code) {
    return spawnSync(process.execPath, ['-e', code], {
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, LIB },
    });
  }

  it('does not keep the process alive once the work is done (idle workers are unref-ed)', () => {
    const child = runScript(`
      const { testWithTimeoutAsync, createRegexWorkerPool } = require(process.env.LIB);
      const pool = createRegexWorkerPool({ size: 2 });
      Promise.all([testWithTimeoutAsync(/a/, 'a'), pool.warmup()]).then(() => console.log('done'));
    `);
    assert.equal(child.error, undefined, 'the child process did not exit on its own');
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), 'done');
  });

  it('keeps the process alive while a task is still running', () => {
    const child = runScript(`
      const { testWithTimeoutAsync } = require(process.env.LIB);
      testWithTimeoutAsync(/(a+)+/, 'a'.repeat(40) + '!', { timeoutMs: 300 })
        .catch((err) => console.log(err.code));
    `);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), 'ERR_REGEX_TIMEOUT');
  });
});

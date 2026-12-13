// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Fault injection: replaces node:worker_threads' Worker with a fake one to
// check how the pool behaves when workers fail in ways that are hard to
// trigger for real (crash at start-up, exit while busy, never coming online,
// malformed replies). Every failure must reject the task (fail closed) and
// the pool must recover.

const { describe, it, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const workerThreads = require('node:worker_threads');

class FakeWorker extends EventEmitter {
  static instances = [];
  static nextBehavior = 'normal';

  constructor(file, options) {
    super();
    this.behavior = FakeWorker.nextBehavior;
    if (this.behavior === 'throw-on-construct') {
      throw new Error('cannot create thread');
    }
    this.file = file;
    this.options = options;
    this.refed = true;
    this.terminated = false;
    FakeWorker.instances.push(this);
    process.nextTick(() => {
      if (this.behavior === 'error-on-start') {
        this.emit('error', new Error('boom'));
        this.emit('exit', 1);
      } else if (this.behavior !== 'never-online') {
        this.emit('online');
      }
    });
  }

  postMessage(task) {
    this.refedWhileBusy = this.refed;
    process.nextTick(() => {
      switch (this.behavior) {
        case 'exit-while-busy':
          this.emit('exit', 1);
          break;
        case 'messageerror':
          this.emit('messageerror', new Error('could not deserialize'));
          break;
        case 'bad-replies':
          this.emit('message', null);
          this.emit('message', 'nonsense');
          this.emit('message', { id: task.id + 1, ok: true, matched: true });
          this.emit('message', { id: task.id, ok: true, matched: false });
          break;
        default:
          this.emit('message', {
            id: task.id,
            ok: true,
            matched: new RegExp(task.source, task.flags).test(task.input),
          });
      }
    });
  }

  ref() {
    this.refed = true;
  }

  unref() {
    this.refed = false;
  }

  terminate() {
    this.terminated = true;
    process.nextTick(() => this.emit('exit', 1));
    return Promise.resolve(1);
  }
}

const LIB_DIR = `${path.sep}lib${path.sep}`;

function clearLibCache() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes(LIB_DIR)) delete require.cache[key];
  }
}

describe('RegexWorkerPool fault handling (fake workers)', () => {
  const RealWorker = workerThreads.Worker;
  let lib;

  before(() => {
    workerThreads.Worker = FakeWorker;
    clearLibCache();
    lib = require('../../lib/index.js');
  });

  after(() => {
    workerThreads.Worker = RealWorker;
    clearLibCache();
  });

  beforeEach(() => {
    FakeWorker.instances = [];
    FakeWorker.nextBehavior = 'normal';
  });

  it('starts workers with least privilege: empty env, no argv/execArgv, resource limits', async () => {
    const pool = lib.createRegexWorkerPool();
    assert.equal(await pool.test(/a/, 'a'), true);
    const [worker] = FakeWorker.instances;
    assert.equal(path.basename(worker.file), 'worker.js');
    assert.deepEqual(worker.options.env, {});
    assert.deepEqual(worker.options.argv, []);
    assert.deepEqual(worker.options.execArgv, []);
    assert.equal(worker.options.stdin, false);
    assert.deepEqual(worker.options.resourceLimits, lib.defaults.pool.resourceLimits);
    await pool.close();
  });

  it('refs the worker while busy and unrefs it when idle', async () => {
    const pool = lib.createRegexWorkerPool();
    await pool.test(/a/, 'a');
    const [worker] = FakeWorker.instances;
    assert.equal(worker.refedWhileBusy, true);
    assert.equal(worker.refed, false);
    await pool.close();
    assert.equal(worker.terminated, true);
  });

  it('rejects when a worker cannot be created, then recovers', async () => {
    const pool = lib.createRegexWorkerPool();
    FakeWorker.nextBehavior = 'throw-on-construct';
    await assert.rejects(pool.test(/a/, 'a'), (err) => {
      assert.equal(err.code, lib.codes.REGEX_WORKER_FAILED);
      assert.match(err.cause.message, /cannot create thread/);
      return true;
    });
    FakeWorker.nextBehavior = 'normal';
    assert.equal(await pool.test(/a/, 'a'), true);
    await pool.close();
  });

  it('rejects when a worker crashes at start-up, then recovers', async () => {
    const pool = lib.createRegexWorkerPool();
    FakeWorker.nextBehavior = 'error-on-start';
    await assert.rejects(pool.test(/a/, 'a'), (err) => {
      assert.equal(err.code, lib.codes.REGEX_WORKER_FAILED);
      assert.match(err.cause.message, /boom/);
      return true;
    });
    assert.equal(pool.stats.workers, 0);
    FakeWorker.nextBehavior = 'normal';
    assert.equal(await pool.test(/a/, 'a'), true);
    await pool.close();
  });

  it('rejects when a worker exits while busy', async () => {
    const pool = lib.createRegexWorkerPool();
    FakeWorker.nextBehavior = 'exit-while-busy';
    await assert.rejects(pool.test(/a/, 'a'), { code: lib.codes.REGEX_WORKER_FAILED });
    await pool.close();
  });

  it('rejects on messageerror', async () => {
    const pool = lib.createRegexWorkerPool();
    FakeWorker.nextBehavior = 'messageerror';
    await assert.rejects(pool.test(/a/, 'a'), { code: lib.codes.REGEX_WORKER_FAILED });
    await pool.close();
  });

  it('ignores malformed or unrelated replies', async () => {
    const pool = lib.createRegexWorkerPool();
    FakeWorker.nextBehavior = 'bad-replies';
    // Only the reply with the right id counts (it says "false").
    assert.equal(await pool.test(/a/, 'a'), false);
    await pool.close();
  });

  it('rejects when a worker never comes online (start-up timeout)', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const pool = lib.createRegexWorkerPool();
      FakeWorker.nextBehavior = 'never-online';
      const pending = assert.rejects(pool.test(/a/, 'a'), (err) => {
        assert.equal(err.code, lib.codes.REGEX_WORKER_FAILED);
        assert.match(err.cause.message, /did not start/);
        return true;
      });
      mock.timers.tick(10_000);
      await pending;
      assert.equal(FakeWorker.instances[0].terminated, true);
      await pool.close();
    } finally {
      mock.timers.reset();
    }
  });

  it('a failure in one task does not affect queued tasks', async () => {
    const pool = lib.createRegexWorkerPool({ size: 1 });
    FakeWorker.nextBehavior = 'exit-while-busy';
    const failing = pool.test(/a/, 'a');
    FakeWorker.nextBehavior = 'normal';
    const queued = pool.test(/b/, 'b');
    await assert.rejects(failing, { code: lib.codes.REGEX_WORKER_FAILED });
    assert.equal(await queued, true);
    await pool.close();
  });
});

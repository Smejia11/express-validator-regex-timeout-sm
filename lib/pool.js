// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { codes, RegexTimeoutError, RegexPoolError } = require('./errors');
const {
  compilePattern,
  normalizePoolOptions,
  normalizeTestOptions,
  assertString,
} = require('./options');

const WORKER_FILE = path.join(__dirname, 'worker.js');
const WORKER_STARTUP_TIMEOUT_MS = 10_000;
const WARMUP_TIMEOUT_MS = 1000;

// Internal entry point used by the validators: the pattern was already
// compiled and validated when the validator was created.
const kRun = Symbol('RegexWorkerPool.run');

function noop() {}

function poolClosedError() {
  return new RegexPoolError(codes.REGEX_POOL_CLOSED, 'The regex worker pool is closed');
}

/**
 * A small pool of worker threads that evaluate regular expressions.
 *
 * Each worker evaluates one expression at a time. If an evaluation exceeds
 * its time limit the worker is terminated (which interrupts the regex engine)
 * and a new one is started for the next task, so the main thread's event
 * loop is never blocked by a malicious input.
 *
 * Availability limits:
 * - at most `size` evaluations run in parallel;
 * - at most `maxQueue` tasks wait for a free worker (more are rejected at once);
 * - a task waits at most `maxWaitMs` in the queue (then it is rejected).
 * Every limit fails closed: the task is rejected, never silently accepted.
 */
class RegexWorkerPool {
  #options;
  #slots;
  #queue = [];
  #closed = false;
  #closing = null;
  #nextId = 0;

  constructor(options) {
    this.#options = normalizePoolOptions(options);
    this.#slots = Array.from({ length: this.#options.size }, () => ({
      worker: null, // Worker | null
      online: false, // whether the worker emitted 'online'
      task: null, // task being evaluated or waiting for the worker to start
      timer: null, // startup timer or execution timer
    }));
  }

  /** Maximum number of worker threads. */
  get size() {
    return this.#options.size;
  }

  /** Whether close() was called. A closed pool rejects every new task. */
  get closed() {
    return this.#closed;
  }

  /** A snapshot of the pool state, useful for metrics and health checks. */
  get stats() {
    let workers = 0;
    let busy = 0;
    for (const slot of this.#slots) {
      if (slot.worker !== null) workers += 1;
      if (slot.task !== null) busy += 1;
    }
    return { size: this.#options.size, workers, busy, queued: this.#queue.length };
  }

  /**
   * Evaluates `pattern` against `input` in a worker thread.
   * Resolves to true/false; rejects with RegexTimeoutError or RegexPoolError.
   */
  test(pattern, input, options) {
    try {
      const opts = normalizeTestOptions(options, false, 'RegexWorkerPool#test() options');
      assertString(input);
      const { source, flags } = compilePattern(pattern, opts.flags, opts.fullMatch);
      return this[kRun](source, flags, input, opts.timeoutMs);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  /**
   * Starts every worker now (for example during application startup), so the
   * first requests do not pay the worker start-up cost.
   */
  warmup() {
    const runs = [];
    for (let i = 0; i < this.#options.size; i += 1) {
      runs.push(this[kRun]('^$', '', '', WARMUP_TIMEOUT_MS));
    }
    return Promise.all(runs).then(noop);
  }

  /**
   * Terminates all workers. Queued and running tasks are rejected with
   * ERR_REGEX_POOL_CLOSED. Safe to call more than once.
   */
  close() {
    if (this.#closing !== null) {
      return this.#closing;
    }
    this.#closed = true;
    for (const task of this.#queue.splice(0)) {
      clearTimeout(task.queueTimer);
      task.reject(poolClosedError());
    }
    const terminations = [];
    for (const slot of this.#slots) {
      const task = slot.task;
      slot.task = null;
      terminations.push(this.#discardWorker(slot));
      if (task !== null) {
        task.reject(poolClosedError());
      }
    }
    this.#closing = Promise.all(terminations).then(noop);
    return this.#closing;
  }

  [kRun](source, flags, input, timeoutMs) {
    if (this.#closed) {
      return Promise.reject(poolClosedError());
    }
    return new Promise((resolve, reject) => {
      const task = {
        id: this.#takeId(),
        source,
        flags,
        input,
        timeoutMs,
        resolve,
        reject,
        queueTimer: null,
      };
      const slot = this.#slots.find((candidate) => candidate.task === null);
      if (slot !== undefined) {
        this.#start(slot, task);
        return;
      }
      if (this.#queue.length >= this.#options.maxQueue) {
        reject(
          new RegexPoolError(
            codes.REGEX_QUEUE_FULL,
            `The regex worker pool queue is full (${this.#options.maxQueue} pending tasks)`,
          ),
        );
        return;
      }
      task.queueTimer = setTimeout(() => this.#expireQueued(task), this.#options.maxWaitMs);
      this.#queue.push(task);
    });
  }

  #takeId() {
    this.#nextId = this.#nextId >= Number.MAX_SAFE_INTEGER ? 1 : this.#nextId + 1;
    return this.#nextId;
  }

  #expireQueued(task) {
    const index = this.#queue.indexOf(task);
    if (index === -1) {
      return;
    }
    this.#queue.splice(index, 1);
    task.reject(
      new RegexPoolError(
        codes.REGEX_QUEUE_TIMEOUT,
        `The task waited more than ${this.#options.maxWaitMs} ms for a free regex worker`,
      ),
    );
  }

  #start(slot, task) {
    slot.task = task;
    if (slot.worker === null) {
      try {
        this.#spawn(slot);
      } catch (err) {
        slot.task = null;
        task.reject(
          new RegexPoolError(codes.REGEX_WORKER_FAILED, 'Could not start a regex worker', {
            cause: err,
          }),
        );
        return;
      }
    }
    // Keep the process alive while there is work in progress.
    slot.worker.ref();
    if (slot.online) {
      this.#post(slot);
    }
    // Otherwise the task is posted from the 'online' handler. Worker start-up
    // time is deliberately not counted against the task's timeout.
  }

  #post(slot) {
    const task = slot.task;
    slot.timer = setTimeout(() => this.#onTimeout(slot, task), task.timeoutMs);
    slot.worker.postMessage({
      id: task.id,
      source: task.source,
      flags: task.flags,
      input: task.input,
    });
  }

  #spawn(slot) {
    const worker = new Worker(WORKER_FILE, {
      // Least privilege: evaluating a regex needs no environment variables
      // (which often hold secrets), no CLI arguments and no inherited flags
      // such as --inspect or --require hooks.
      env: {},
      argv: [],
      execArgv: [],
      stdin: false,
      resourceLimits: { ...this.#options.resourceLimits },
    });
    slot.worker = worker;
    slot.online = false;
    slot.timer = setTimeout(() => {
      this.#onWorkerFailure(
        slot,
        worker,
        new Error(`The regex worker did not start within ${WORKER_STARTUP_TIMEOUT_MS} ms`),
      );
    }, WORKER_STARTUP_TIMEOUT_MS);

    worker.on('online', () => {
      if (slot.worker !== worker) {
        return;
      }
      clearTimeout(slot.timer);
      slot.timer = null;
      slot.online = true;
      if (slot.task !== null) {
        this.#post(slot);
      } else {
        worker.unref();
      }
    });
    worker.on('message', (message) => this.#onMessage(slot, worker, message));
    worker.on('error', (err) => this.#onWorkerFailure(slot, worker, err));
    worker.on('messageerror', (err) => this.#onWorkerFailure(slot, worker, err));
    worker.on('exit', (exitCode) => {
      this.#onWorkerFailure(slot, worker, new Error(`The regex worker exited with code ${exitCode}`));
    });
  }

  #onMessage(slot, worker, message) {
    if (slot.worker !== worker) {
      return;
    }
    const task = slot.task;
    if (task === null || message === null || typeof message !== 'object' || message.id !== task.id) {
      return;
    }
    clearTimeout(slot.timer);
    slot.timer = null;
    slot.task = null;
    if (message.ok === true) {
      task.resolve(message.matched === true);
    } else {
      task.reject(
        new RegexPoolError(
          codes.REGEX_EXECUTION_FAILED,
          'The regular expression could not be evaluated',
          { cause: new Error(String(message.error)) },
        ),
      );
    }
    this.#drain(slot);
  }

  #onTimeout(slot, task) {
    if (slot.task !== task) {
      return;
    }
    slot.timer = null;
    slot.task = null;
    // Terminating the worker interrupts the regex engine immediately.
    this.#discardWorker(slot);
    task.reject(new RegexTimeoutError(task.timeoutMs, task.input.length));
    this.#drain(slot);
  }

  #onWorkerFailure(slot, worker, err) {
    if (slot.worker !== worker) {
      return;
    }
    const task = slot.task;
    slot.task = null;
    this.#discardWorker(slot);
    if (task !== null) {
      task.reject(
        new RegexPoolError(codes.REGEX_WORKER_FAILED, 'The regex worker failed', { cause: err }),
      );
    }
    this.#drain(slot);
  }

  #discardWorker(slot) {
    const worker = slot.worker;
    slot.worker = null;
    slot.online = false;
    if (slot.timer !== null) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    if (worker === null) {
      return Promise.resolve();
    }
    return worker.terminate().then(noop, noop);
  }

  #drain(slot) {
    while (slot.task === null && this.#queue.length > 0 && !this.#closed) {
      const task = this.#queue.shift();
      clearTimeout(task.queueTimer);
      task.queueTimer = null;
      this.#start(slot, task);
    }
    if (slot.task === null && slot.worker !== null) {
      // An idle worker must not keep the process alive.
      slot.worker.unref();
    }
  }
}

function createRegexWorkerPool(options) {
  return new RegexWorkerPool(options);
}

let defaultPool = null;

/**
 * The shared pool used by regexTimeoutAsync() and testWithTimeoutAsync()
 * when no `pool` option is given. Created lazily on first use.
 */
function getDefaultPool() {
  if (defaultPool === null || defaultPool.closed) {
    defaultPool = new RegexWorkerPool();
  }
  return defaultPool;
}

/** Closes the shared pool (if it was created). A later call to it creates a new one. */
function closeDefaultPool() {
  const pool = defaultPool;
  defaultPool = null;
  return pool === null ? Promise.resolve() : pool.close();
}

module.exports = {
  kRun,
  RegexWorkerPool,
  createRegexWorkerPool,
  getDefaultPool,
  closeDefaultPool,
};

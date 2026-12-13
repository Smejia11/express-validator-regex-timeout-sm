// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Worker thread that evaluates regular expressions for RegexWorkerPool.
// If an evaluation runs too long, the main thread terminates this worker and
// starts a new one, so the main event loop is never blocked.

const { parentPort, isMainThread } = require('node:worker_threads');

if (isMainThread || parentPort === null) {
  throw new Error('lib/worker.js must be run as a worker thread by RegexWorkerPool');
}

const MAX_CACHED_PATTERNS = 64;
const cache = new Map();

function compile(source, flags) {
  const key = `${flags}/${source}`;
  let regex = cache.get(key);
  if (regex === undefined) {
    regex = new RegExp(source, flags);
    if (cache.size >= MAX_CACHED_PATTERNS) {
      // Evict the least recently used entry (Map keeps insertion order).
      cache.delete(cache.keys().next().value);
    }
  } else {
    cache.delete(key);
  }
  cache.set(key, regex);
  return regex;
}

function describe(err) {
  return err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown error';
}

parentPort.on('message', (task) => {
  // Validate every message, even though only RegexWorkerPool talks to us.
  if (task === null || typeof task !== 'object' || !Number.isSafeInteger(task.id)) {
    return;
  }
  const { id, source, flags, input } = task;
  if (typeof source !== 'string' || typeof flags !== 'string' || typeof input !== 'string') {
    parentPort.postMessage({ id, ok: false, error: 'Malformed task' });
    return;
  }
  if (flags.includes('g') || flags.includes('y')) {
    parentPort.postMessage({ id, ok: false, error: 'Stateful flags (g, y) are not allowed' });
    return;
  }
  let matched;
  try {
    matched = compile(source, flags).test(input);
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: describe(err) });
    return;
  }
  parentPort.postMessage({ id, ok: true, matched });
});

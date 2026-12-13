// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { defaults, compilePattern, normalizeTestOptions, assertString } = require('./options');
const { runWithTimeout } = require('./sync');
const {
  RegexWorkerPool,
  createRegexWorkerPool,
  getDefaultPool,
  closeDefaultPool,
} = require('./pool');
const { regexTimeout, regexTimeoutAsync } = require('./validators');
const {
  codes,
  RegexTimeoutError,
  RegexPoolError,
  RegexValidationError,
} = require('./errors');

/**
 * Low-level helper: evaluates `pattern` against `input` synchronously with a
 * timeout. Returns true/false or throws RegexTimeoutError.
 * The pattern is compiled on every call; prefer regexTimeout() in hot paths.
 */
function testWithTimeout(pattern, input, options) {
  const opts = normalizeTestOptions(options, false, 'testWithTimeout() options');
  assertString(input);
  const { regex } = compilePattern(pattern, opts.flags, opts.fullMatch);
  return runWithTimeout(regex, input, opts.timeoutMs);
}

/**
 * Low-level helper: evaluates `pattern` against `input` in a worker thread.
 * Resolves to true/false; rejects with RegexTimeoutError or RegexPoolError.
 */
function testWithTimeoutAsync(pattern, input, options) {
  let opts;
  try {
    opts = normalizeTestOptions(options, true, 'testWithTimeoutAsync() options');
    if (opts.pool !== undefined && !(opts.pool instanceof RegexWorkerPool)) {
      throw new TypeError(
        'The "pool" option must be a RegexWorkerPool created with createRegexWorkerPool()',
      );
    }
  } catch (err) {
    return Promise.reject(err);
  }
  const pool = opts.pool === undefined ? getDefaultPool() : opts.pool;
  return pool.test(pattern, input, {
    timeoutMs: opts.timeoutMs,
    flags: opts.flags,
    fullMatch: opts.fullMatch,
  });
}

module.exports = {
  // express-validator validators
  regexTimeout,
  regexTimeoutAsync,
  // low-level helpers
  testWithTimeout,
  testWithTimeoutAsync,
  // worker pool
  RegexWorkerPool,
  createRegexWorkerPool,
  getDefaultPool,
  closeDefaultPool,
  // errors
  codes,
  RegexTimeoutError,
  RegexPoolError,
  RegexValidationError,
  // configuration
  defaults,
};

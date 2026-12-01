'use strict';

const { normalizeValidatorOptions } = require('./options');
const { runWithTimeout } = require('./sync');
const { kRun, RegexWorkerPool, getDefaultPool } = require('./pool');
const { codes, RegexTimeoutError, RegexValidationError } = require('./errors');

const HOOK_WARNING_CODE = 'REGEX_TIMEOUT_HOOK_ERROR';
const warnedHooks = new WeakSet();

function warnHookFailure(hook, err) {
  // One warning per hook function: a hook that keeps failing during an
  // attack must not flood the logs.
  if (warnedHooks.has(hook)) {
    return;
  }
  warnedHooks.add(hook);
  const detail = err instanceof Error ? err.message : String(err);
  process.emitWarning(`An onTimeout/onUnavailable hook threw an error: ${detail}`, {
    code: HOOK_WARNING_CODE,
  });
}

/**
 * Calls a monitoring hook without letting it break validation: synchronous
 * throws and rejected promises are caught and reported as a process warning.
 */
function callHook(hook, info, meta) {
  if (hook === undefined) {
    return;
  }
  try {
    const result = hook(info, meta);
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      result.then(undefined, (err) => warnHookFailure(hook, err));
    }
  } catch (err) {
    warnHookFailure(hook, err);
  }
}

/**
 * Information passed to the hooks. It contains the input *length* but never
 * the input itself, so it can be logged without leaking user data.
 */
function eventInfo(config, code, value, meta, cause) {
  const info = {
    code,
    mode: config.mode,
    pattern: config.source,
    flags: config.flags,
    timeoutMs: config.timeoutMs,
    inputLength: value.length,
    cause,
  };
  if (meta !== null && typeof meta === 'object') {
    if (typeof meta.path === 'string') info.path = meta.path;
    if (typeof meta.location === 'string') info.location = meta.location;
  }
  return Object.freeze(info);
}

function rejectValue(code, message, cause) {
  return new RegexValidationError(code, message, cause === undefined ? undefined : { cause });
}

/** Cheap checks that run before any regular expression. */
function checkValue(config, value) {
  // Allowlist on the type: arrays (?a=1&a=2), objects and numbers are rejected
  // instead of being coerced to strings.
  if (typeof value !== 'string') {
    throw rejectValue(codes.VALUE_NOT_STRING, config.messages.notString);
  }
  if (value.length > config.maxLength) {
    throw rejectValue(codes.VALUE_TOO_LONG, config.messages.tooLong);
  }
}

function timeoutFailure(config, value, meta, err) {
  callHook(config.onTimeout, eventInfo(config, codes.VALUE_TIMEOUT, value, meta, err), meta);
  return rejectValue(codes.VALUE_TIMEOUT, config.messages.timeout, err);
}

function unavailableFailure(config, value, meta, err) {
  callHook(config.onUnavailable, eventInfo(config, codes.VALUE_UNAVAILABLE, value, meta, err), meta);
  return rejectValue(codes.VALUE_UNAVAILABLE, config.messages.unavailable, err);
}

/**
 * Creates a synchronous validator for express-validator's `.custom()`.
 *
 * The regular expression runs on the main thread inside node:vm with a
 * timeout: a malicious input blocks the event loop for at most `timeoutMs`.
 * Use regexTimeoutAsync() to keep the event loop completely free.
 *
 * @returns {(value: unknown, meta?: object) => true}
 */
function regexTimeout(pattern, options) {
  const config = normalizeValidatorOptions(pattern, options, 'sync');

  return function regexTimeoutValidator(value, meta) {
    checkValue(config, value);
    let matched;
    try {
      matched = runWithTimeout(config.regex, value, config.timeoutMs);
    } catch (err) {
      if (err instanceof RegexTimeoutError) {
        throw timeoutFailure(config, value, meta, err);
      }
      // For example a RangeError from the regex engine: fail closed.
      throw unavailableFailure(config, value, meta, err);
    }
    if (!matched) {
      throw rejectValue(codes.VALUE_NO_MATCH, config.messages.noMatch);
    }
    return true;
  };
}

/**
 * Creates an asynchronous validator for express-validator's `.custom()`.
 *
 * The regular expression runs in a worker thread. If it exceeds `timeoutMs`
 * the worker is terminated, so the main event loop is never blocked.
 *
 * @returns {(value: unknown, meta?: object) => Promise<true>}
 */
function regexTimeoutAsync(pattern, options) {
  const config = normalizeValidatorOptions(pattern, options, 'async');
  if (config.pool !== undefined && !(config.pool instanceof RegexWorkerPool)) {
    throw new TypeError(
      'The "pool" option must be a RegexWorkerPool created with createRegexWorkerPool()',
    );
  }

  return async function regexTimeoutAsyncValidator(value, meta) {
    checkValue(config, value);
    const pool = config.pool === undefined ? getDefaultPool() : config.pool;
    let matched;
    try {
      matched = await pool[kRun](config.source, config.flags, value, config.timeoutMs);
    } catch (err) {
      if (err instanceof RegexTimeoutError) {
        throw timeoutFailure(config, value, meta, err);
      }
      // Queue full, queue timeout, closed pool or failed worker: fail closed
      // with a generic message (the original error is kept as `cause`).
      throw unavailableFailure(config, value, meta, err);
    }
    if (!matched) {
      throw rejectValue(codes.VALUE_NO_MATCH, config.messages.noMatch);
    }
    return true;
  };
}

module.exports = { regexTimeout, regexTimeoutAsync };

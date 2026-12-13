// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { types } = require('node:util');

/**
 * Secure defaults. Every value can be overridden per validator or per pool,
 * but the defaults are chosen so that forgetting an option is still safe.
 */
const defaults = Object.freeze({
  timeoutMs: 50,
  maxLength: 1000,
  fullMatch: true,
  pool: Object.freeze({
    size: 1,
    maxQueue: 100,
    maxWaitMs: 1000,
    resourceLimits: Object.freeze({
      maxOldGenerationSizeMb: 32,
      maxYoungGenerationSizeMb: 8,
      codeRangeSizeMb: 8,
      stackSizeMb: 4,
    }),
  }),
});

const LIMITS = Object.freeze({
  maxTimeoutMs: 60_000,
  maxPoolSize: 64,
  maxQueue: 1_000_000,
  maxWaitMs: 600_000,
  minResourceLimitMb: 1,
  maxResourceLimitMb: 65_536,
  maxStackSizeMb: 1024,
});

const MESSAGE_KEYS = Object.freeze(['notString', 'tooLong', 'noMatch', 'timeout', 'unavailable']);
const VALIDATOR_KEYS = Object.freeze([
  'timeoutMs',
  'maxLength',
  'flags',
  'fullMatch',
  'messages',
  'onTimeout',
  'onUnavailable',
]);
const ASYNC_VALIDATOR_KEYS = Object.freeze([...VALIDATOR_KEYS, 'pool']);
const TEST_KEYS = Object.freeze(['timeoutMs', 'flags', 'fullMatch']);
const ASYNC_TEST_KEYS = Object.freeze([...TEST_KEYS, 'pool']);
const POOL_KEYS = Object.freeze(['size', 'maxQueue', 'maxWaitMs', 'resourceLimits']);
const RESOURCE_LIMIT_KEYS = Object.freeze(Object.keys(defaults.pool.resourceLimits));

/**
 * Reads an options object exactly once into a fresh null-prototype object,
 * rejecting unknown keys. Reading once avoids time-of-check/time-of-use bugs
 * with getters, and rejecting unknown keys catches typos such as `timeout`
 * instead of `timeoutMs` at startup instead of silently using a default.
 */
function readOptions(options, allowedKeys, what) {
  const result = Object.create(null);
  if (options === undefined) {
    return result;
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(`${what} must be an object`);
  }
  for (const key of Object.keys(options)) {
    if (!allowedKeys.includes(key)) {
      throw new TypeError(
        `Unknown option "${key}" in ${what}. Valid options are: ${allowedKeys.join(', ')}`,
      );
    }
    result[key] = options[key];
  }
  return result;
}

function integerOption(value, name, min, max) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TypeError(`The "${name}" option must be an integer`);
  }
  if (value < min || value > max) {
    throw new RangeError(`The "${name}" option must be between ${min} and ${max}`);
  }
  return value;
}

function booleanOption(value, name) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`The "${name}" option must be a boolean`);
  }
  return value;
}

function functionOption(value, name) {
  if (typeof value !== 'function') {
    throw new TypeError(`The "${name}" option must be a function`);
  }
  return value;
}

function timeoutOption(value) {
  return value === undefined
    ? defaults.timeoutMs
    : integerOption(value, 'timeoutMs', 1, LIMITS.maxTimeoutMs);
}

function fullMatchOption(value) {
  return value === undefined ? defaults.fullMatch : booleanOption(value, 'fullMatch');
}

/**
 * Validates and compiles a pattern once, when the validator is created
 * (fail fast at startup instead of on the first request).
 *
 * - Accepts a RegExp or a string (with the `flags` option).
 * - Rejects the `g` and `y` flags, which make RegExp#test() stateful.
 * - With `fullMatch` (the default) wraps the pattern as `^(?:pattern)$`, so
 *   the whole value must match. This fixes the two classic mistakes: missing
 *   anchors and the `^a|b$` precedence trap. The `m` flag is rejected in that
 *   mode because it would turn `^`/`$` into line anchors ("evil\nok" would
 *   pass).
 *
 * Patterns must come from the developer, never from user input: this package
 * protects against malicious *input*, not against malicious *patterns*.
 */
function compilePattern(pattern, flagsOption, fullMatch) {
  let source;
  let flags;
  if (types.isRegExp(pattern)) {
    if (flagsOption !== undefined) {
      throw new TypeError('The "flags" option can only be used when the pattern is a string');
    }
    source = pattern.source;
    flags = pattern.flags;
  } else if (typeof pattern === 'string') {
    if (flagsOption !== undefined && typeof flagsOption !== 'string') {
      throw new TypeError('The "flags" option must be a string');
    }
    source = pattern;
    flags = flagsOption === undefined ? '' : flagsOption;
  } else {
    throw new TypeError('The pattern must be a RegExp or a string');
  }

  // Compile the pattern exactly as written first. A syntactically valid
  // pattern cannot "escape" the wrapper group added below (e.g. "a)|(.*" is
  // rejected here as invalid before it could become "^(?:a)|(.*)$").
  const original = new RegExp(source, flags);
  flags = original.flags;

  if (flags.includes('g') || flags.includes('y')) {
    throw new TypeError(
      'The "g" and "y" flags are not allowed: they make RegExp#test() stateful (lastIndex)',
    );
  }
  if (fullMatch && flags.includes('m')) {
    throw new TypeError(
      'The "m" flag cannot be used with fullMatch: it turns ^ and $ into line anchors, ' +
        'so a value such as "evil\\nvalid" would pass. Remove the flag or set fullMatch: false',
    );
  }

  // Always build a new RegExp owned by this package: a RegExp object passed
  // in by the caller could carry an overridden `exec` method.
  const effectiveSource = fullMatch ? `^(?:${original.source})$` : original.source;
  return {
    regex: new RegExp(effectiveSource, flags),
    source: effectiveSource,
    flags,
  };
}

function messagesOption(value, maxLength) {
  const messages = {
    notString: 'Value must be a string',
    tooLong: `Value must be at most ${maxLength} characters long`,
    noMatch: 'Value has an invalid format',
    timeout: 'Value could not be validated in time',
    unavailable: 'Value could not be validated',
  };
  const custom = readOptions(value, MESSAGE_KEYS, 'the "messages" option');
  for (const key of Object.keys(custom)) {
    if (typeof custom[key] !== 'string' || custom[key].length === 0) {
      throw new TypeError(`messages.${key} must be a non-empty string`);
    }
    messages[key] = custom[key];
  }
  return Object.freeze(messages);
}

/**
 * Normalizes the options of regexTimeout() (mode "sync") and
 * regexTimeoutAsync() (mode "async"). Returns a frozen config object.
 */
function normalizeValidatorOptions(pattern, options, mode) {
  const isAsync = mode === 'async';
  const fnName = isAsync ? 'regexTimeoutAsync()' : 'regexTimeout()';
  const raw = readOptions(options, isAsync ? ASYNC_VALIDATOR_KEYS : VALIDATOR_KEYS, `${fnName} options`);

  const timeoutMs = timeoutOption(raw.timeoutMs);
  const maxLength =
    raw.maxLength === undefined
      ? defaults.maxLength
      : integerOption(raw.maxLength, 'maxLength', 0, Number.MAX_SAFE_INTEGER);
  const fullMatch = fullMatchOption(raw.fullMatch);
  const onTimeout = raw.onTimeout === undefined ? undefined : functionOption(raw.onTimeout, 'onTimeout');
  const onUnavailable =
    raw.onUnavailable === undefined ? undefined : functionOption(raw.onUnavailable, 'onUnavailable');
  const messages = messagesOption(raw.messages, maxLength);
  const { regex, source, flags } = compilePattern(pattern, raw.flags, fullMatch);

  return Object.freeze({
    mode,
    regex,
    source,
    flags,
    timeoutMs,
    maxLength,
    messages,
    onTimeout,
    onUnavailable,
    pool: raw.pool,
  });
}

/**
 * Normalizes the options of testWithTimeout()/testWithTimeoutAsync() and
 * RegexWorkerPool#test().
 */
function normalizeTestOptions(options, allowPool, what) {
  const raw = readOptions(options, allowPool ? ASYNC_TEST_KEYS : TEST_KEYS, what);
  return {
    timeoutMs: timeoutOption(raw.timeoutMs),
    flags: raw.flags,
    fullMatch: fullMatchOption(raw.fullMatch),
    pool: raw.pool,
  };
}

function normalizePoolOptions(options) {
  const raw = readOptions(options, POOL_KEYS, 'RegexWorkerPool options');
  const resourceLimits = { ...defaults.pool.resourceLimits };
  const customLimits = readOptions(raw.resourceLimits, RESOURCE_LIMIT_KEYS, 'the "resourceLimits" option');
  for (const key of Object.keys(customLimits)) {
    const value = customLimits[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(`resourceLimits.${key} must be a number`);
    }
    // Very small limits are rejected on purpose: a worker started with a tiny
    // stack (e.g. stackSizeMb: 0.1) can crash the whole Node.js process.
    const max = key === 'stackSizeMb' ? LIMITS.maxStackSizeMb : LIMITS.maxResourceLimitMb;
    if (value < LIMITS.minResourceLimitMb || value > max) {
      throw new RangeError(
        `resourceLimits.${key} must be between ${LIMITS.minResourceLimitMb} and ${max}`,
      );
    }
    resourceLimits[key] = value;
  }
  return Object.freeze({
    size:
      raw.size === undefined
        ? defaults.pool.size
        : integerOption(raw.size, 'size', 1, LIMITS.maxPoolSize),
    maxQueue:
      raw.maxQueue === undefined
        ? defaults.pool.maxQueue
        : integerOption(raw.maxQueue, 'maxQueue', 0, LIMITS.maxQueue),
    maxWaitMs:
      raw.maxWaitMs === undefined
        ? defaults.pool.maxWaitMs
        : integerOption(raw.maxWaitMs, 'maxWaitMs', 1, LIMITS.maxWaitMs),
    resourceLimits: Object.freeze(resourceLimits),
  });
}

function assertString(input) {
  if (typeof input !== 'string') {
    throw new TypeError('The input must be a string');
  }
}

module.exports = {
  defaults,
  LIMITS,
  compilePattern,
  normalizeValidatorOptions,
  normalizeTestOptions,
  normalizePoolOptions,
  assertString,
};

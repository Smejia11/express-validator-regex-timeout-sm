// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

/**
 * Error codes used by this package. They are stable and safe to compare
 * against in application code (for example to choose an HTTP status code).
 */
const codes = Object.freeze({
  // Low-level evaluation errors.
  REGEX_TIMEOUT: 'ERR_REGEX_TIMEOUT',
  REGEX_QUEUE_FULL: 'ERR_REGEX_QUEUE_FULL',
  REGEX_QUEUE_TIMEOUT: 'ERR_REGEX_QUEUE_TIMEOUT',
  REGEX_POOL_CLOSED: 'ERR_REGEX_POOL_CLOSED',
  REGEX_WORKER_FAILED: 'ERR_REGEX_WORKER_FAILED',
  REGEX_EXECUTION_FAILED: 'ERR_REGEX_EXECUTION_FAILED',
  // Validation results thrown by the validator functions.
  VALUE_NOT_STRING: 'ERR_VALUE_NOT_STRING',
  VALUE_TOO_LONG: 'ERR_VALUE_TOO_LONG',
  VALUE_NO_MATCH: 'ERR_VALUE_NO_MATCH',
  VALUE_TIMEOUT: 'ERR_VALUE_TIMEOUT',
  VALUE_UNAVAILABLE: 'ERR_VALUE_UNAVAILABLE',
});

const POOL_CODES = new Set([
  codes.REGEX_QUEUE_FULL,
  codes.REGEX_QUEUE_TIMEOUT,
  codes.REGEX_POOL_CLOSED,
  codes.REGEX_WORKER_FAILED,
  codes.REGEX_EXECUTION_FAILED,
]);

const VALIDATION_CODES = new Set([
  codes.VALUE_NOT_STRING,
  codes.VALUE_TOO_LONG,
  codes.VALUE_NO_MATCH,
  codes.VALUE_TIMEOUT,
  codes.VALUE_UNAVAILABLE,
]);

function setName(ErrorClass, name) {
  Object.defineProperty(ErrorClass.prototype, 'name', {
    value: name,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

/**
 * The regular expression did not finish within the time limit.
 *
 * The message never contains the input or the pattern, so it is safe to
 * forward to clients. Only the input length is kept, for diagnostics.
 */
class RegexTimeoutError extends Error {
  constructor(timeoutMs, inputLength, options) {
    super(`Regular expression evaluation exceeded ${timeoutMs} ms`, options);
    this.code = codes.REGEX_TIMEOUT;
    this.timeoutMs = timeoutMs;
    this.inputLength = inputLength;
  }
}
setName(RegexTimeoutError, 'RegexTimeoutError');

/**
 * The worker pool could not evaluate the expression: the queue is full, the
 * task waited too long, the pool is closed, or a worker failed.
 */
class RegexPoolError extends Error {
  constructor(code, message, options) {
    if (!POOL_CODES.has(code)) {
      throw new TypeError(`Unknown RegexPoolError code: ${String(code)}`);
    }
    super(message, options);
    this.code = code;
  }
}
setName(RegexPoolError, 'RegexPoolError');

/**
 * Thrown by the validator functions when a value is rejected. Its message is
 * the (configurable, generic) text that express-validator reports to clients.
 */
class RegexValidationError extends Error {
  constructor(code, message, options) {
    if (!VALIDATION_CODES.has(code)) {
      throw new TypeError(`Unknown RegexValidationError code: ${String(code)}`);
    }
    super(message, options);
    this.code = code;
  }
}
setName(RegexValidationError, 'RegexValidationError');

module.exports = {
  codes,
  RegexTimeoutError,
  RegexPoolError,
  RegexValidationError,
};

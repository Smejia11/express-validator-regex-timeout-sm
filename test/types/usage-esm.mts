// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

// Type tests for the ESM entry point (compiled, never executed).
import {
  regexTimeout,
  regexTimeoutAsync,
  testWithTimeout,
  testWithTimeoutAsync,
  createRegexWorkerPool,
  RegexWorkerPool,
  RegexValidationError,
  RegexTimeoutError,
  codes,
  defaults,
  type RegexEventInfo,
} from 'express-validator-regex-timeout-sm';

const sync = regexTimeout(/^[a-z]+$/, { timeoutMs: 20, maxLength: 64 });
const ok: true = sync('abc', { path: 'username', location: 'body' });

const pool: RegexWorkerPool = createRegexWorkerPool({ size: 2, maxQueue: 10, maxWaitMs: 500 });
const asyncValidator = regexTimeoutAsync('[a-z]+', {
  flags: 'i',
  pool,
  messages: { noMatch: 'Invalid username' },
  onTimeout(info: RegexEventInfo) {
    const length: number = info.inputLength;
    void length;
  },
});
const result: Promise<true> = asyncValidator('abc');

const matched: boolean = testWithTimeout('a|b', 'a', { fullMatch: false });
const matchedAsync: Promise<boolean> = testWithTimeoutAsync(/a/, 'a', { pool });

try {
  sync(42);
} catch (err) {
  if (err instanceof RegexValidationError && err.code === codes.VALUE_TIMEOUT) {
    const cause = err.cause;
    void cause;
  }
  if (err instanceof RegexTimeoutError) {
    const ms: number = err.timeoutMs;
    void ms;
  }
}

const defaultTimeout: number = defaults.timeoutMs;

// @ts-expect-error unknown options are rejected by the types too
regexTimeout(/a/, { timeout: 10 });
// @ts-expect-error the pattern must be a RegExp or a string
regexTimeout(42);

void ok; void result; void matched; void matchedAsync; void defaultTimeout;

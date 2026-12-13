// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

// ESM entry point. It re-exports the CommonJS implementation instead of
// shipping a second copy of the code, so `import` and `require` share the
// same classes and the same default worker pool (no "dual package hazard":
// `instanceof` checks and pools work the same from both module systems).
import cjs from '../lib/index.js';

export const {
  regexTimeout,
  regexTimeoutAsync,
  testWithTimeout,
  testWithTimeoutAsync,
  RegexWorkerPool,
  createRegexWorkerPool,
  getDefaultPool,
  closeDefaultPool,
  codes,
  RegexTimeoutError,
  RegexPoolError,
  RegexValidationError,
  defaults,
} = cjs;

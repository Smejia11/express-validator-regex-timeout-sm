// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

// ES modules, without express-validator.
//   node examples/standalone.mjs

import {
  testWithTimeout,
  testWithTimeoutAsync,
  createRegexWorkerPool,
  RegexTimeoutError,
} from 'express-validator-regex-timeout-sm';

console.log(testWithTimeout(/[A-Z]{3}-\d{4}/, 'ABC-1234')); // true
console.log(testWithTimeout(/[A-Z]{3}-\d{4}/, 'ABC-1234 and more')); // false: full match

const pool = createRegexWorkerPool();
try {
  await pool.test(/(a+)+/, `${'a'.repeat(40)}!`, { timeoutMs: 100 });
} catch (err) {
  console.log(err instanceof RegexTimeoutError, err.code); // true ERR_REGEX_TIMEOUT
}
console.log(await testWithTimeoutAsync('[0-9]+', '2026', { pool })); // true
await pool.close();

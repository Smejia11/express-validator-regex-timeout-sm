// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Shows the difference between a plain regex and a protected one.
//   node examples/redos-demo.js

const { regexTimeout, regexTimeoutAsync, closeDefaultPool } = require('express-validator-regex-timeout-sm');

const pattern = /^(a+)+$/;
const input = `${'a'.repeat(24)}!`; // keep this small: the plain regex really blocks

function time(label, fn) {
  const start = process.hrtime.bigint();
  let outcome;
  try {
    outcome = fn();
  } catch (err) {
    outcome = err.code;
  }
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  console.log(`${label.padEnd(34)} ${String(outcome).padEnd(18)} ${ms.toFixed(1)} ms`);
}

async function main() {
  time('plain RegExp#test (event loop blocked)', () => pattern.test(input));
  time('regexTimeout, timeoutMs: 50', () => regexTimeout(pattern, { timeoutMs: 50 })(input));

  let ticks = 0;
  const interval = setInterval(() => {
    ticks += 1;
  }, 5);
  const start = process.hrtime.bigint();
  const outcome = await regexTimeoutAsync(pattern, { timeoutMs: 50 })(input).catch((err) => err.code);
  clearInterval(interval);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  console.log(`${'regexTimeoutAsync, timeoutMs: 50'.padEnd(34)} ${String(outcome).padEnd(18)} ${ms.toFixed(1)} ms`);
  console.log(`  the event loop kept running meanwhile: ${ticks} timer ticks`);
  await closeDefaultPool();
}

main();

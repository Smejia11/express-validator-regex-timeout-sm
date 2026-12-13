// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Benchmark: overhead on normal input and behaviour under a ReDoS attack.
//
//   npm run bench                full run
//   node bench/run.js --quick    fewer iterations, for a smoke test
//
// Prints Markdown tables. Numbers depend on the machine: compare rows from the
// same run, not with results from other machines. If the optional `re2`
// package is installed (npm install --no-save re2), it is included too.

const os = require('node:os');
const { testWithTimeout, createRegexWorkerPool } = require('../lib');

const QUICK = process.argv.includes('--quick');
const N_NATIVE = QUICK ? 20_000 : 200_000;
const N_SYNC = QUICK ? 1_000 : 10_000;
const N_ASYNC = QUICK ? 500 : 5_000;
const N_CONCURRENT = QUICK ? 1_000 : 10_000;
const N_ATTACKS = QUICK ? 3 : 10;
const TIMEOUT_MS = 50;

// Normal traffic: an email-like pattern and a valid value.
const SAFE_PATTERN = '[\\w.+-]+@[\\w-]+\\.[\\w.-]+';
const SAFE_INPUT = 'jane.doe+news@example.com';

// Attack: nested quantifier and an input that almost matches.
const EVIL_PATTERN = '(a+)+';
const evilInput = (n) => `${'a'.repeat(n)}!`;

let re2 = null;
try {
  re2 = require('re2'); // optional, not a dependency
} catch {
  re2 = null;
}

const now = () => process.hrtime.bigint();
const ms = (start) => Number(now() - start) / 1e6;

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { mean, p50: percentile(sorted, 50), p99: percentile(sorted, 99) };
}

const fmtMs = (value) => (value < 0.1 ? `${(value * 1000).toFixed(1)} µs` : `${value.toFixed(2)} ms`);

function table(headers, rows) {
  const lines = [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`];
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  console.log(`${lines.join('\n')}\n`);
}

// Records the longest gap between ticks of a 1 ms timer while `fn` runs: when
// the event loop is blocked, the timer cannot fire and the gap grows.
async function withLoopDelay(fn) {
  const tick = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  let last = now();
  let maxGap = 0;
  const timer = setInterval(() => {
    const t = now();
    maxGap = Math.max(maxGap, Number(t - last) / 1e6);
    last = t;
  }, 1);
  await tick();
  await tick();
  last = now();
  maxGap = 0;
  const result = await fn();
  await tick();
  await tick();
  clearInterval(timer);
  return { result, maxDelayMs: maxGap };
}

function loopNative(regex, input, n) {
  const start = now();
  for (let i = 0; i < n; i++) regex.test(input);
  return ms(start) / n;
}

async function overhead() {
  console.log('## 1. Overhead on valid input\n');
  console.log(`Pattern \`^(?:${SAFE_PATTERN})$\`, input \`${SAFE_INPUT}\`.\n`);

  const rows = [];
  const native = new RegExp(`^(?:${SAFE_PATTERN})$`);
  loopNative(native, SAFE_INPUT, 1000); // warm up
  rows.push(['`RegExp#test` (no protection)', fmtMs(loopNative(native, SAFE_INPUT, N_NATIVE)), '—', '—']);

  if (re2) {
    const r = new re2(`^(?:${SAFE_PATTERN})$`);
    loopNative(r, SAFE_INPUT, 1000);
    rows.push(['`re2`', fmtMs(loopNative(r, SAFE_INPUT, N_NATIVE)), '—', '—']);
  }

  const syncSamples = [];
  for (let i = 0; i < 200; i++) testWithTimeout(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
  for (let i = 0; i < N_SYNC; i++) {
    const start = now();
    testWithTimeout(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
    syncSamples.push(ms(start));
  }
  const sync = summarize(syncSamples);
  rows.push(['`testWithTimeout` (sync, `node:vm`)', fmtMs(sync.mean), fmtMs(sync.p50), fmtMs(sync.p99)]);

  const pool = createRegexWorkerPool({ size: 1 });
  await pool.warmup();
  for (let i = 0; i < 200; i++) await pool.test(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
  const asyncSamples = [];
  for (let i = 0; i < N_ASYNC; i++) {
    const start = now();
    await pool.test(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
    asyncSamples.push(ms(start));
  }
  await pool.close();
  const asyncStats = summarize(asyncSamples);
  rows.push([
    '`pool.test` (async, warm worker, one at a time)',
    fmtMs(asyncStats.mean),
    fmtMs(asyncStats.p50),
    fmtMs(asyncStats.p99),
  ]);

  table(['Method', 'Mean per call', 'p50', 'p99'], rows);
}

async function throughput() {
  console.log('## 2. Async throughput with concurrent requests\n');
  console.log(`${N_CONCURRENT} valid values, 50 in flight at a time.\n`);

  const rows = [];
  for (const size of [1, 2, 4]) {
    const pool = createRegexWorkerPool({ size, maxQueue: 100 });
    await pool.warmup();
    let next = 0;
    const start = now();
    const runner = async () => {
      while (next < N_CONCURRENT) {
        next += 1;
        await pool.test(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
      }
    };
    await Promise.all(Array.from({ length: 50 }, runner));
    const seconds = ms(start) / 1000;
    await pool.close();
    rows.push([`\`size: ${size}\``, `${Math.round(N_CONCURRENT / seconds).toLocaleString('en-US')} values/s`]);
  }
  table(['Pool', 'Throughput'], rows);
}

async function attack() {
  console.log('## 3. Under attack\n');
  console.log(
    `Pattern \`^(?:${EVIL_PATTERN})$\`, input \`"a".repeat(n) + "!"\`, \`timeoutMs: ${TIMEOUT_MS}\`. ` +
      '"Event loop blocked" is the longest gap between ticks of a 1 ms timer while the value was evaluated ' +
      '(a few ms is the normal timer granularity).\n',
  );

  const rows = [];
  const native = new RegExp(`^(?:${EVIL_PATTERN})$`);
  native.test(evilInput(16)); // warm up
  for (const n of QUICK ? [20, 22] : [20, 22, 24, 26]) {
    const { result, maxDelayMs } = await withLoopDelay(async () => {
      const start = now();
      native.test(evilInput(n));
      return ms(start);
    });
    rows.push([`\`RegExp#test\`, n = ${n}`, 'false (after finishing)', fmtMs(result), fmtMs(maxDelayMs)]);
  }

  if (re2) {
    const r = new re2(`^(?:${EVIL_PATTERN})$`);
    const n = 100_000;
    const { result, maxDelayMs } = await withLoopDelay(async () => {
      const start = now();
      r.test(evilInput(n));
      return ms(start);
    });
    rows.push([`\`re2\`, n = ${n.toLocaleString('en-US')}`, 'false', fmtMs(result), fmtMs(maxDelayMs)]);
  }

  {
    const n = 40; // about 10 hours without protection
    const { result, maxDelayMs } = await withLoopDelay(async () => {
      const start = now();
      let outcome;
      try {
        testWithTimeout(EVIL_PATTERN, evilInput(n), { timeoutMs: TIMEOUT_MS });
        outcome = 'no timeout';
      } catch (err) {
        outcome = err.code;
      }
      return { outcome, time: ms(start) };
    });
    rows.push([`\`testWithTimeout\` (sync), n = ${n}`, `\`${result.outcome}\``, fmtMs(result.time), fmtMs(maxDelayMs)]);
  }

  {
    const n = 40;
    const pool = createRegexWorkerPool({ size: 1 });
    await pool.warmup();
    const { result, maxDelayMs } = await withLoopDelay(async () => {
      const start = now();
      const outcome = await pool.test(EVIL_PATTERN, evilInput(n), { timeoutMs: TIMEOUT_MS }).then(
        () => 'no timeout',
        (err) => err.code,
      );
      return { outcome, time: ms(start) };
    });
    rows.push([`\`pool.test\` (async), n = ${n}`, `\`${result.outcome}\``, fmtMs(result.time), fmtMs(maxDelayMs)]);

    // The worker was terminated: the next value pays for a new worker.
    const start = now();
    await pool.test(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS });
    const restart = ms(start);
    await pool.close();
    table(['Method', 'Result', 'Time to answer', 'Event loop blocked'], rows);
    console.log(`Next valid value after an async timeout (includes starting a new worker): ${fmtMs(restart)}.\n`);
  }
}

async function mixed() {
  console.log('## 4. Valid traffic during a sustained attack (async)\n');
  console.log(
    `${N_ATTACKS} malicious values sent together, then valid values every 5 ms while they are processed. ` +
      'Shows how long valid values wait while workers are busy with malicious values.\n',
  );

  const rows = [];
  for (const size of [1, 4]) {
    const pool = createRegexWorkerPool({ size, maxQueue: 100, maxWaitMs: 2000 });
    await pool.warmup();
    const attacks = Array.from({ length: N_ATTACKS }, () =>
      pool.test(EVIL_PATTERN, evilInput(40), { timeoutMs: TIMEOUT_MS }).catch((err) => err.code),
    );
    const latencies = [];
    const failures = [];
    let done = false;
    const allAttacks = Promise.all(attacks).then((codes) => {
      done = true;
      return codes;
    });
    const valid = (async () => {
      while (!done) {
        const start = now();
        await pool.test(SAFE_PATTERN, SAFE_INPUT, { timeoutMs: TIMEOUT_MS }).then(
          () => latencies.push(ms(start)),
          (err) => failures.push(err.code),
        );
        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });
      }
    })();
    const codes = await allAttacks;
    await valid;
    await pool.close();
    const timeouts = codes.filter((code) => code === 'ERR_REGEX_TIMEOUT').length;
    const s = latencies.length ? summarize(latencies) : null;
    rows.push([
      `\`size: ${size}\``,
      `${timeouts}/${N_ATTACKS}`,
      String(latencies.length),
      s ? fmtMs(s.p50) : '—',
      s ? fmtMs(Math.max(...latencies)) : '—',
      failures.length ? `${failures.length} (${[...new Set(failures)].join(', ')})` : '0',
    ]);
  }
  table(['Pool', 'Attacks timed out', 'Valid values answered', 'Valid p50', 'Valid max', 'Valid rejected'], rows);
}

async function main() {
  const cpus = os.cpus();
  console.log('# Benchmark results\n');
  console.log(
    `Node.js ${process.version} · ${os.platform()} ${os.arch()} · ${cpus.length} CPUs (${cpus[0]?.model ?? 'unknown'})` +
      `${re2 ? ` · re2 ${require('re2/package.json').version}` : ''}${QUICK ? ' · quick mode' : ''}\n`,
  );
  await overhead();
  await throughput();
  await attack();
  await mixed();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

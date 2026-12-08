# Benchmark

[`bench/run.js`](../bench/run.js) measures what this package costs on normal input and what it
does under a ReDoS attack. It has no dependencies; if the optional `re2` package is installed, it
is included as a reference.

```sh
npm run bench                     # full run, a few seconds
node bench/run.js --quick         # smoke test
npm install --no-save re2 && npm run bench   # include re2
```

Numbers depend on the machine and on what else it is running. Compare rows **from the same run**,
and run the script on your own hardware before drawing conclusions about yours.

## Results

Node.js v22.23.5 · linux x64 · 4 vCPUs (Intel Xeon @ 2.10GHz, shared cloud container) ·
re2 1.27.2 · 2026-12-08. A second run gave similar numbers (within about 30 %) for
sections 1 and 3. Sections 2 and 4 varied more: throughput with `size: 2` and `size: 4` swapped
places (58,313 and 71,709 values/s), and with `size: 4` under attack the valid-value p50 was
23.91 ms instead of 0.21 ms (maximum 172 ms, none rejected). Treat those two sections as
indicative.

### 1. Overhead on valid input

Pattern `^(?:[\w.+-]+@[\w-]+\.[\w.-]+)$`, input `jane.doe+news@example.com`.

| Method | Mean per call | p50 | p99 |
|---|---|---|---|
| `RegExp#test` (no protection) | 0.1 µs | — | — |
| `re2` | 0.2 µs | — | — |
| `testWithTimeout` (sync, `node:vm`) | 97.8 µs | 80.5 µs | 0.43 ms |
| `pool.test` (async, warm worker, one at a time) | 51.0 µs | 46.2 µs | 0.13 ms |

### 2. Async throughput with concurrent requests

10000 valid values, 50 in flight at a time.

| Pool | Throughput |
|---|---|
| `size: 1` | 27,805 values/s |
| `size: 2` | 63,416 values/s |
| `size: 4` | 60,179 values/s |

### 3. Under attack

Pattern `^(?:(a+)+)$`, input `"a".repeat(n) + "!"`, `timeoutMs: 50`. "Event loop blocked" is the longest gap between ticks of a 1 ms timer while the value was evaluated (a few ms is the normal timer granularity).

| Method | Result | Time to answer | Event loop blocked |
|---|---|---|---|
| `RegExp#test`, n = 20 | false (after finishing) | 6.49 ms | 6.54 ms |
| `RegExp#test`, n = 22 | false (after finishing) | 24.47 ms | 24.49 ms |
| `RegExp#test`, n = 24 | false (after finishing) | 95.97 ms | 96.03 ms |
| `RegExp#test`, n = 26 | false (after finishing) | 404.44 ms | 404.50 ms |
| `re2`, n = 100,000 | false | 0.24 ms | 1.09 ms |
| `testWithTimeout` (sync), n = 40 | `ERR_REGEX_TIMEOUT` | 50.80 ms | 50.92 ms |
| `pool.test` (async), n = 40 | `ERR_REGEX_TIMEOUT` | 49.96 ms | 1.51 ms |

Next valid value after an async timeout (includes starting a new worker): 23.97 ms.

### 4. Valid traffic during a sustained attack (async)

10 malicious values sent together, then valid values every 5 ms while they are processed. Shows how long valid values wait while workers are busy with malicious values.

| Pool | Attacks timed out | Valid values answered | Valid p50 | Valid max | Valid rejected |
|---|---|---|---|---|---|
| `size: 1` | 10/10 | 1 | 780.94 ms | 780.94 ms | 0 |
| `size: 4` | 10/10 | 8 | 0.21 ms | 175.69 ms | 0 |

## What the results show

- **Overhead on valid input is small in absolute terms, large in relative terms.** Running the
  regex directly takes about 0.1 µs; the sync mode adds about 0.1 ms per value and the async mode
  about 0.05 ms. For an HTTP request that is usually negligible, but do not use this package in a
  hot loop over millions of values: use a fixed, reviewed pattern or `re2` there.
- **Without protection, each extra character multiplies the time.** From `n = 20` to `n = 26` the
  plain regex went from about 6 ms to about 400 ms, with the event loop blocked the whole time.
- **Sync mode bounds the time, but still blocks the event loop** for `timeoutMs` (about 50 ms per
  malicious value). That is why the README recommends async mode for public endpoints.
- **Async mode does not block the event loop**: the longest gap was about 1.5 ms, which is normal
  timer jitter. A timeout costs about 24 ms more on the next value, to start a new worker.
- **The pool size matters under attack.** With `size: 1`, a valid value sent during a burst of 10
  malicious values waited about 780 ms. With `size: 4`, valid values waited much less (slowest about
  176 ms in both runs), although how much less varied between runs. No valid value was rejected in either case. Size the
  pool for the attacks you want to absorb, and add rate limiting in front.
- **`re2` removes the problem instead of bounding it**: 100,000 characters in 0.24 ms. When your
  patterns fit its syntax and you can install a native addon, prefer it (see
  [Alternatives](../README.md#alternatives-re2-and-v8s-linear-engine)).
- **Throughput** with a warm pool was 27,805 valid values/s with one worker and 60,000–72,000 with
  two or four on this 4-vCPU machine. Beyond two workers the main thread, which sends every value
  to a worker and reads the answer, becomes the limit.

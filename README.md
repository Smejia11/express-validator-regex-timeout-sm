# express-validator-regex-timeout-sm

[![CI](https://github.com/Smejia11/express-validator-regex-timeout-sm/actions/workflows/ci.yml/badge.svg)](https://github.com/Smejia11/express-validator-regex-timeout-sm/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Smejia11/express-validator-regex-timeout-sm/actions/workflows/codeql.yml/badge.svg)](https://github.com/Smejia11/express-validator-regex-timeout-sm/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Smejia11/express-validator-regex-timeout-sm/badge)](https://scorecard.dev/viewer/?uri=github.com/Smejia11/express-validator-regex-timeout-sm)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17459/badge)](https://www.bestpractices.dev/projects/17459)
[![OpenSSF Baseline](https://www.bestpractices.dev/projects/17459/baseline)](https://www.bestpractices.dev/projects/17459/baseline-2)
[![Socket Badge](https://badge.socket.dev/npm/package/express-validator-regex-timeout-sm/1.0.12)](https://badge.socket.dev/npm/package/express-validator-regex-timeout-sm/1.0.12)
[![npm](https://img.shields.io/npm/v/express-validator-regex-timeout-sm)](https://www.npmjs.com/package/express-validator-regex-timeout-sm)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**ReDoS-safe regex validation for [express-validator](https://express-validator.github.io/).**
Run your patterns with a time limit — synchronously with `node:vm` or asynchronously in a
worker thread pool — so a malicious input can't freeze your Node.js server.

🌐 **Overview page (Spanish):** [https://smejia11.github.io/express-validator-regex-timeout-sm-page/](https://smejia11.github.io/express-validator-regex-timeout-sm-page/)

```js
const { body } = require('express-validator');
const { regexTimeoutAsync } = require('express-validator-regex-timeout-sm');

app.post('/users', body('username').custom(regexTimeoutAsync(/[a-z0-9_]{3,16}/)), handler);
```

Zero runtime dependencies · CommonJS and ESM · TypeScript types included · Node.js ≥ 20

🇪🇸 [Leer en español](README.es.md)

## Contents

- [The problem: ReDoS](#the-problem-redos)
- [How this package solves it](#how-this-package-solves-it)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Sync or async?](#sync-or-async)
- [Alternatives: RE2 and V8's linear engine](#alternatives-re2-and-v8s-linear-engine)
- [Use cases](#use-cases)
- [API reference](#api-reference)
- [Security model and limitations](#security-model-and-limitations)
- [Security practices of this project](#security-practices-of-this-project)
- [Documentation for AI agents and auditors](#documentation-for-ai-agents-and-auditors)
- [Used in](#used-in)
- [Compatibility](#compatibility)
- [Contributing, security policy and license](#contributing-security-policy-and-license)

## The problem: ReDoS

Most regular expression engines, including V8's (used by Node.js), use *backtracking*.
Some patterns — typically nested quantifiers such as `(a+)+` or overlapping
alternatives such as `(a|aa)*` — need an exponential number of steps on certain inputs
that **do not** match. This is called *catastrophic backtracking*, and an attacker who
can send such an input causes a **Regular expression Denial of Service (ReDoS)**,
[CWE-1333](https://cwe.mitre.org/data/definitions/1333.html).

Time measured for `/^(a+)+$/.test('a'.repeat(n) + '!')` with [`bench/run.js`](bench/run.js)
(Node.js 22, 4-vCPU cloud machine; see [docs/BENCHMARK.md](docs/BENCHMARK.md)):

| n (characters) | 20 | 22 | 24 | 26 |
|---|---|---|---|---|
| time | 6 ms | 24 ms | 96 ms | 404 ms |

Each extra character roughly doubles the time, so 40 characters would take hours. The absolute
numbers depend on the machine; the growth does not.

Node.js runs your JavaScript on **a single event loop**. While a regular expression is
backtracking, the process cannot do anything else: every other request, timer and health
check waits. One short request can take a whole server down, and in Kubernetes the liveness
probe can start restarting pods.

express-validator's built-in `matches()` (and any `regex.test()` in your code) runs the
expression directly on the event loop, with no time limit. Writing safe patterns is the real
fix, but in practice vulnerable patterns slip through code review, come from shared
configuration or from third-party code.

## How this package solves it

Every validator applies several independent layers (defense in depth), in this order:

1. **Type allowlist** — only strings are evaluated. Arrays (`?q=a&q=b`), objects
   (`{"$ne": ""}`), numbers and `undefined` are rejected instead of being converted to strings.
2. **Length limit** — `maxLength` (default 1000) is checked *before* the regex runs, which
   is cheap and removes most attack inputs.
3. **Full match by default** — the pattern is wrapped as `^(?:pattern)$`, so the whole value
   must match. This prevents the two classic validation bugs: forgotten anchors, and the
   `^a|b$` precedence trap (which only checks that the value *starts* with `a` or *ends*
   with `b`).
4. **Time limit** — the regex runs with `timeoutMs` (default 50 ms):
   - `regexTimeout()` uses `node:vm`'s `timeout`, which interrupts the regex engine;
   - `regexTimeoutAsync()` runs it in a worker thread that is terminated on timeout, so the
     event loop is never blocked.
5. **Fail closed** — a timeout, a full queue or a worker failure *rejects* the value. Error
   messages are generic (they never contain the input or the pattern) and monitoring hooks
   receive the input *length*, never the input itself.

Options are validated when the validator is created (unknown options, invalid patterns,
dangerous flags), so mistakes fail at startup instead of on the first request.

## Installation

```sh
npm install express-validator-regex-timeout-sm
```

- Node.js 20 or newer.
- `express-validator` 6 or newer if you use it (optional peer dependency): the validators are
  plain functions for `.custom()`, so the package itself does not import express-validator.

## Quick start

### CommonJS

```js
const express = require('express');
const { body, validationResult } = require('express-validator');
const { regexTimeoutAsync } = require('express-validator-regex-timeout-sm');

const app = express();
app.use(express.json({ limit: '10kb' }));

app.post(
  '/users',
  body('username').custom(regexTimeoutAsync(/[a-z0-9_]{3,16}/, { maxLength: 16 })),
  (req, res) => {
    const result = validationResult(req);
    if (!result.isEmpty()) {
      // Do not send back `value`: express-validator includes the submitted input in each error.
      const errors = result.array().map(({ msg, path, location }) => ({ msg, path, location }));
      return res.status(400).json({ errors });
    }
    res.status(201).json({ username: req.body.username });
  },
);
```

### ES modules

```js
import { body } from 'express-validator';
import { regexTimeout, regexTimeoutAsync } from 'express-validator-regex-timeout-sm';
```

A rejected value produces an express-validator error such as:

```json
{ "type": "field", "value": "John Doe!", "msg": "Value has an invalid format", "path": "username", "location": "body" }
```

The `msg` from this package never contains the input, but express-validator adds the raw input as
`value`. Do not return `value` to the client (as in the example above): reflecting a malicious
payload back can enable injection attacks and leaks data into logs and proxies.

## Sync or async?

| | `regexTimeout()` (sync) | `regexTimeoutAsync()` (async) |
|---|---|---|
| Where the regex runs | main thread, inside `node:vm` | a worker thread from a pool |
| Event loop during an attack | blocked for up to `timeoutMs` per value | never blocked |
| Overhead per validation ([measured](docs/BENCHMARK.md)) | ≈ 0.1 ms (vm watchdog thread) | ≈ 0.05 ms round trip on a warm worker |
| Extra start-up cost | none | ≈ 25–50 ms per worker start (first use, or after a timeout) |
| Extra resources | none | one thread per worker (`size`, default 1) |
| Recommended for | internal tools, scripts, low-traffic services | public endpoints and anything reachable by attackers |

Both give exactly the same validation result (this is checked by differential tests).

## Alternatives: RE2 and V8's linear engine

A timeout bounds the damage; a **linear-time engine** removes catastrophic backtracking
altogether. Both are valid choices, for different situations:

| | This package | [`re2`](https://www.npmjs.com/package/re2) (Google RE2 bindings) | V8 linear engine (`--enable-experimental-regexp-engine`) |
|---|---|---|---|
| How it protects | time limit + length limit, fails closed | linear-time matching, no backtracking | linear-time matching for regexes with the `l` flag |
| JavaScript regex syntax | **all of it** (same engine as `RegExp`) | no backreferences, lookahead or lookbehind | no backreferences or lookahead; some other features rejected (see below) |
| Malicious input costs | up to `timeoutMs` per value (sync: main thread; async: one worker) | proportional to input length | proportional to input length |
| Installation | pure JavaScript, zero dependencies | native addon: downloads a prebuilt binary or compiles with `node-gyp` | built into Node.js, but needs a V8 flag on the whole process |
| Status | stable API (SemVer) | mature, widely used | experimental V8 flag |
| Best for | keeping existing patterns as they are, patterns from configuration, express-validator | new patterns you control, high-volume validation, when you can ship a native addon | experiments; not recommended in production |

Checked on Node.js 22 with `re2` 1.27.2 (scripts not included; results may change with other
versions):

- `re2` and the `l` flag both rejected `(a)\1` and `(?=a)a` when the regex was created.
  `re2` also rejected `(?<=a)b`; the `l` flag accepted it but rejected `\p{L}+` with the `u` flag.
- `new RE2(...)` is not an instance of `RegExp`, so code that checks `instanceof RegExp` treats
  it differently.
- `--enable-experimental-regexp-engine-on-excessive-backtracks` switches to the linear engine
  only for patterns it supports: `/^((a+)+)\1?$/` on 26 `a` characters plus `!` still took
  about 4.6 s, while this package stopped it at the 50 ms timeout.

**Rule of thumb:** if your patterns fit RE2's syntax and you can install a native addon, prefer
`re2`: it fixes the problem instead of bounding it. Use this package when you need full
JavaScript regex syntax, cannot rewrite or audit every pattern, or want a pure-JavaScript
dependency — and keep writing patterns without nested quantifiers either way.

## Use cases

### 1. Validate a body field

```js
const { body } = require('express-validator');
const { regexTimeout } = require('express-validator-regex-timeout-sm');

const isUsername = regexTimeout(/[a-z0-9_]{3,16}/, { maxLength: 16 });

app.post('/users', body('username').custom(isUsername), handler);
```

Create the validator **once** (at module load) and reuse it: the pattern is compiled and the
options are validated only once.

### 2. Public endpoints: never block the event loop

```js
const { regexTimeoutAsync } = require('express-validator-regex-timeout-sm');

const isCoupon = regexTimeoutAsync(/[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}/, { timeoutMs: 100 });

app.post('/redeem', body('coupon').custom(isCoupon), handler);
```

Without a `pool` option, async validators share one lazily created pool
(`getDefaultPool()`), with one worker by default.

### 3. Query strings, route parameters, headers and cookies

```js
const { query, param, header, cookie } = require('express-validator');

app.get('/search', query('q').custom(regexTimeout(/[\p{L}\p{N} ]{1,50}/u, { maxLength: 50 })), handler);
app.get('/products/:sku', param('sku').custom(regexTimeout(/[A-Z]{3}-\d{4}/)), handler);
app.get('/me', header('x-request-id').custom(regexTimeout(/[0-9a-f-]{36}/i)), handler);
app.get('/prefs', cookie('theme').custom(regexTimeout(/light|dark/)), handler); // needs cookie-parser
```

`?q=a&q=b` arrives as an array and is rejected with "Value must be a string" (express-validator's
standard validators would instead validate each element converted to a string).

### 4. Arrays and nested fields

```js
app.post(
  '/posts',
  body('tags').isArray({ min: 1, max: 10 }),
  body('tags.*').custom(regexTimeoutAsync(/[a-z0-9-]{2,30}/)).withMessage('Invalid tag'),
  body('author.email').custom(regexTimeoutAsync(/[^@\s]+@[^@\s]+\.[a-z]{2,}/i, { maxLength: 254 })),
  handler,
);
```

### 5. `checkSchema()`

```js
const { checkSchema } = require('express-validator');

app.post(
  '/signup',
  checkSchema(
    {
      email: { custom: { options: regexTimeoutAsync(/[^@\s]+@[^@\s]+\.[a-z]{2,}/i, { maxLength: 254 }) } },
      nickname: { optional: true, custom: { options: regexTimeout(/[a-zA-Z]{2,12}/) } },
    },
    ['body'],
  ),
  handler,
);
```

### 6. Combine with other validators

Put cheap checks first and use `.bail()` so the regex only runs when they pass:

```js
body('name')
  .optional()
  .isLength({ max: 40 }).withMessage('Too long')
  .bail()
  .custom(regexTimeout(/[\p{L} '-]+/u, { maxLength: 40 }))
  .withMessage('Use only letters, spaces, apostrophes and hyphens');
```

`.withMessage()` replaces the message of the validator just before it, including ours.

### 7. Custom or translated messages

```js
const isPhone = regexTimeout(/\+?[0-9]{7,15}/, {
  maxLength: 16,
  messages: {
    notString: 'Debe ser texto',
    tooLong: 'Máximo 16 caracteres',
    noMatch: 'Número de teléfono inválido',
    timeout: 'No se pudo validar a tiempo',
    unavailable: 'No se pudo validar, intenta de nuevo',
  },
});
```

Keep messages generic: never include the submitted value.

### 8. Detect and log ReDoS attempts

```js
const isCode = regexTimeoutAsync(/(?:[a-z]+\d*)+/, {
  onTimeout(info) {
    logger.warn(
      {
        event: 'regex_timeout',
        path: info.path, // field, e.g. "code"
        location: info.location, // "body", "query"...
        inputLength: info.inputLength,
        pattern: info.pattern,
        timeoutMs: info.timeoutMs,
      },
      'Possible ReDoS attempt',
    );
  },
});
```

A timeout on a pattern you wrote is either an attack or a pattern that needs fixing; both deserve
an alert. `info.path` can contain text chosen by the client (with `body('items.*')` it includes the
keys the client sent), so it is escaped before it reaches the hook: control, format
(bidirectional and invisible, such as zero-width spaces) and line-separator characters and lone
surrogates become `\uXXXX`, and it is cut to 200 characters. It can be logged as is. Log `info`,
never the second argument `meta`: `meta.req` holds the whole request, including the value that
was rejected, and `meta.path` is not escaped. Hooks can be async; if a hook throws or rejects, validation still fails closed and a
single process warning (`REGEX_TIMEOUT_HOOK_ERROR`) is emitted per hook.

### 9. Answer 503 when a value could not be validated

A full queue or a closed pool is not the client's fault. The hooks receive express-validator's
`meta` object (with `req`), so you can flag the request:

```js
const isCode = regexTimeoutAsync(/[A-Z0-9]{8}/, {
  onUnavailable: (info, meta) => {
    meta.req.validationUnavailable = true;
  },
});

app.post('/redeem', body('code').custom(isCode), (req, res) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    const status = req.validationUnavailable ? 503 : 400;
    const errors = result.array().map(({ msg, path, location }) => ({ msg, path, location }));
    return res.status(status).json({ errors });
  }
  // ...
});
```

### 10. Size and tune the worker pool

```js
import { createRegexWorkerPool, regexTimeoutAsync } from 'express-validator-regex-timeout-sm';

const pool = createRegexWorkerPool({
  size: 2, // parallel evaluations (worker threads)
  maxQueue: 50, // waiting tasks; more are rejected at once
  maxWaitMs: 500, // a task waits at most 500 ms for a free worker
  resourceLimits: { maxOldGenerationSizeMb: 32 },
});

await pool.warmup(); // optional: start the workers before accepting traffic

const isSlug = regexTimeoutAsync(/[a-z0-9]+(?:-[a-z0-9]+)*/, { pool });

// Metrics / health checks:
console.log(pool.stats); // { size: 2, workers: 2, busy: 0, queued: 0 }
```

Guidelines:

- Use a **dedicated pool** for endpoints exposed to anonymous users, so an attack on them cannot
  slow down validation elsewhere.
- Under attack each timeout costs `timeoutMs` plus a worker restart. Worst-case wait for a queued
  task is bounded by `maxWaitMs`. Combine this package with **rate limiting** (for example
  `express-rate-limit`) and request size limits (`express.json({ limit })`).
- `size` should not exceed the CPU cores you can spare.

### 11. Graceful shutdown

Idle workers never keep the process alive, but closing pools explicitly is cleaner:

```js
const { closeDefaultPool } = require('express-validator-regex-timeout-sm');

process.on('SIGTERM', () => {
  server.close(async () => {
    await Promise.all([pool.close(), closeDefaultPool()]);
  });
});
```

Tasks still running or queued when a pool closes are rejected (fail closed).

### 12. Patterns from configuration

```js
// config.json: { "skuPattern": "[A-Z]{3}-\\d{4}", "skuFlags": "" }
const isSku = regexTimeout(config.skuPattern, { flags: config.skuFlags });
```

The pattern is compiled when the validator is created, so an invalid pattern stops the
application at startup. Patterns must come from developers or trusted configuration —
**never from user input** (see [Security model](#security-model-and-limitations)).

### 13. Search instead of full match

```js
// Passes if the value *contains* a digit anywhere.
const hasDigit = regexTimeout(/\d/, { fullMatch: false });
```

With `fullMatch: false` the `m` flag is allowed. With the default `fullMatch: true` it is rejected,
because it turns `^`/`$` into line anchors and `"evil\nvalid"` would pass.

### 14. Unicode

```js
const isName = regexTimeout(/[\p{L}\p{M}' -]{1,60}/u, { maxLength: 60 });
isName('José María'); // true
```

`maxLength` counts UTF-16 code units (JavaScript `string.length`): an emoji such as 😀 counts as 2.
Consider normalizing input (`value.normalize('NFC')`) with a sanitizer before validating.

### 15. Without express-validator

The validators are plain functions, and the low-level helpers return booleans:

```js
const { regexTimeoutAsync, testWithTimeoutAsync, RegexValidationError } = require('express-validator-regex-timeout-sm');

// Plain Express middleware
const isSku = regexTimeoutAsync(/[A-Z]{3}-\d{4}/);

async function validateSku(req, res, next) {
  try {
    await isSku(req.params.sku);
    next();
  } catch (err) {
    if (err instanceof RegexValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
}

app.get('/products/:sku', validateSku, showProduct);

// Scripts, queues, other frameworks
async function isValidSku(text) {
  return testWithTimeoutAsync(/[A-Z]{3}-\d{4}/, text, { timeoutMs: 100 });
}
```

`testWithTimeout()` / `testWithTimeoutAsync()` compile the pattern on every call; prefer the
validators in hot paths.

### 16. Testing your application

```js
const { closeDefaultPool } = require('express-validator-regex-timeout-sm');

afterAll(async () => {
  await closeDefaultPool(); // and close any pool you created
});
```

### 17. TypeScript

Types are included for both module systems:

```ts
import { body } from 'express-validator';
import {
  regexTimeoutAsync,
  RegexValidationError,
  codes,
  type RegexEventInfo,
} from 'express-validator-regex-timeout-sm';

const isUsername = regexTimeoutAsync(/[a-z0-9_]{3,16}/, {
  onTimeout: (info: RegexEventInfo) => metrics.increment('regex_timeout', { field: info.path }),
});

router.post('/users', body('username').custom(isUsername));
```

### 18. Joi

`regexTimeout()` and `regexTimeoutAsync()` are plain functions, so they also work as Joi rules.
Copy this adapter (it is tested against Joi 18 in `test/joi`; there is no Joi dependency):

```js
const {
  codes,
  defaults,
  regexTimeout,
  regexTimeoutAsync,
  RegexValidationError,
} = require('express-validator-regex-timeout-sm');

// The reason never contains the value. Joi prints it as
// '"label" failed custom validation because <reason>'.
function reason(err, maxLength) {
  if (err.code === codes.VALUE_TOO_LONG) return `it is longer than ${maxLength} characters`;
  if (err.code === codes.VALUE_TIMEOUT || err.code === codes.VALUE_UNAVAILABLE) {
    return 'it could not be checked in time';
  }
  return 'it does not have the expected format';
}

// Sync (node:vm), for Joi's .custom(). Never pass an async validator to .custom():
// Joi does not wait for promises there, so every value would be accepted.
function joiPattern(pattern, options = {}) {
  const validate = regexTimeout(pattern, options);
  const maxLength = options.maxLength ?? defaults.maxLength;
  return (value, helpers) => {
    try {
      validate(value, { location: 'joi', path: helpers.state.path.join('.') });
      return value;
    } catch (err) {
      if (!(err instanceof RegexValidationError)) throw err;
      return helpers.error('any.custom', { error: new Error(reason(err, maxLength)) });
    }
  };
}

// Async (worker pool), for Joi's .external(). The schema must then be checked with
// validateAsync(), and external rules only run after every other rule has passed.
function joiPatternAsync(pattern, options = {}) {
  const validate = regexTimeoutAsync(pattern, options);
  const maxLength = options.maxLength ?? defaults.maxLength;
  return async (value, helpers) => {
    if (value === undefined) return undefined; // .external() also runs for missing keys
    try {
      await validate(value, { location: 'joi', path: helpers.state.path.join('.') });
      return undefined; // keep the value
    } catch (err) {
      if (!(err instanceof RegexValidationError)) throw err;
      return helpers.error('any.custom', { error: new Error(reason(err, maxLength)) });
    }
  };
}
```

```js
const Joi = require('joi');

const userSchema = Joi.object({
  // Sync rule: works with schema.validate().
  username: Joi.string().required().custom(joiPattern(/[a-z0-9_]{3,16}/, { maxLength: 16 })),
  // Async rule (worker pool, never blocks the event loop): needs validateAsync().
  sku: Joi.string().external(joiPatternAsync(/[A-Z]{3}-\d{4}/, { maxLength: 8 })),
});

app.post('/users', async (req, res, next) => {
  try {
    req.body = await userSchema.validateAsync(req.body);
  } catch (err) {
    if (!err.isJoi) return next(err);
    // Send err.message, not err.details: Joi keeps the original value in details[].context.
    return res.status(400).json({ error: err.message });
  }
  next();
});
```

Things to know about Joi (checked by the tests):

- **Never pass `regexTimeoutAsync()` to `.custom()`.** Joi does not wait for promises there, so
  every value would be accepted. Use `.custom()` with `regexTimeout()`, or `.external()` with
  `regexTimeoutAsync()`.
- `.external()` rules only run with `validateAsync()` (`validate()` throws), and only after every
  other rule has passed. They also run for missing keys, which is why the adapter lets
  `undefined` through; use `.required()` to demand the key.
- The adapter passes Joi's path (for example `items.1`) to `onTimeout` / `onUnavailable` as
  `info.path`, with `location: 'joi'`.
- Joi's own error objects keep the value in `details[].context.value`: log or return
  `err.message`, which does not contain it.

## API reference

### `regexTimeout(pattern, options?)`

Creates a **synchronous** validator `(value, meta?) => true`. It returns `true` or throws a
`RegexValidationError`.

### `regexTimeoutAsync(pattern, options?)`

Creates an **asynchronous** validator `(value, meta?) => Promise<true>`. It resolves to `true` or
rejects with a `RegexValidationError`. It never throws synchronously.

`pattern` is a `RegExp` or a string. Options (both validators):

| Option | Type | Default | Description |
|---|---|---|---|
| `timeoutMs` | integer 1–60000 | `50` | Maximum evaluation time. |
| `maxLength` | integer ≥ 0 | `1000` | Maximum length (UTF-16 code units), checked before the regex runs. |
| `flags` | string | `''` | Flags for **string** patterns only. `g` and `y` are rejected (they make `test()` stateful). |
| `fullMatch` | boolean | `true` | Wrap the pattern as `^(?:pattern)$`. `m` is rejected when `true`. |
| `messages` | object | see below | Custom messages: `notString`, `tooLong`, `noMatch`, `timeout`, `unavailable`. |
| `onTimeout` | `(info, meta) => unknown` | — | Called when an evaluation times out. |
| `onUnavailable` | `(info, meta) => unknown` | — | Called when a value could not be evaluated (queue full, queue timeout, closed pool, worker or engine failure). |
| `pool` | `RegexWorkerPool` | shared pool | **Async only.** Pool to run the evaluation in. |

Unknown options throw a `TypeError` (this catches typos like `timeout` instead of `timeoutMs`).

Default messages:

| Code | Default message |
|---|---|
| `ERR_VALUE_NOT_STRING` | `Value must be a string` |
| `ERR_VALUE_TOO_LONG` | `Value must be at most {maxLength} characters long` |
| `ERR_VALUE_NO_MATCH` | `Value has an invalid format` |
| `ERR_VALUE_TIMEOUT` | `Value could not be validated in time` |
| `ERR_VALUE_UNAVAILABLE` | `Value could not be validated` |

Hook `info` object (frozen): `{ code, mode: 'sync' | 'async', pattern, flags, timeoutMs, inputLength, path?, location?, cause }`.
`pattern` is the effective pattern (after the full-match wrapping). `meta` is express-validator's
`meta` argument (`{ req, location, path, ... }`), or `undefined` outside express-validator. It is
passed unchanged so hooks can flag the request; do not log it, because `meta.req` contains the
input and `meta.path` is not escaped (log `info.path` instead).

### `testWithTimeout(pattern, input, options?)` → `boolean`

Synchronous helper. Options: `timeoutMs`, `flags`, `fullMatch`. Throws `RegexTimeoutError` on timeout
and `TypeError` if `input` is not a string.

### `testWithTimeoutAsync(pattern, input, options?)` → `Promise<boolean>`

Asynchronous helper. Options: `timeoutMs`, `flags`, `fullMatch`, `pool`. Rejects with
`RegexTimeoutError` or `RegexPoolError`.

### `createRegexWorkerPool(options?)` / `new RegexWorkerPool(options?)`

| Option | Type | Default | Description |
|---|---|---|---|
| `size` | integer 1–64 | `1` | Number of worker threads (parallel evaluations). |
| `maxQueue` | integer ≥ 0 | `100` | Tasks allowed to wait for a free worker; more are rejected with `ERR_REGEX_QUEUE_FULL`. |
| `maxWaitMs` | integer ≥ 1 | `1000` | Maximum time in the queue; then `ERR_REGEX_QUEUE_TIMEOUT`. |
| `resourceLimits` | object | `{ maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, codeRangeSizeMb: 8, stackSizeMb: 4 }` | Per-worker limits (values from 1 to 65536; `stackSizeMb` up to 1024). Very small values are rejected because they can crash Node.js. |

Members:

- `pool.test(pattern, input, options?)` → `Promise<boolean>` (options: `timeoutMs`, `flags`, `fullMatch`).
- `pool.warmup()` → `Promise<void>`: starts all workers now.
- `pool.close()` → `Promise<void>`: terminates the workers and rejects pending tasks with `ERR_REGEX_POOL_CLOSED`. Idempotent.
- `pool.stats` → `{ size, workers, busy, queued }`.
- `pool.size`, `pool.closed`.

Workers start lazily, run with an empty environment (`env: {}`, so they cannot read secrets from
`process.env`), no inherited `execArgv`, and the configured `resourceLimits`. Idle workers are
`unref()`-ed, so they never keep the process alive.

### `getDefaultPool()` / `closeDefaultPool()`

The shared pool used when no `pool` option is given. It is created on first use (and again after
`closeDefaultPool()`).

### Errors

| Class | `code` values | Thrown by |
|---|---|---|
| `RegexValidationError` | `ERR_VALUE_NOT_STRING`, `ERR_VALUE_TOO_LONG`, `ERR_VALUE_NO_MATCH`, `ERR_VALUE_TIMEOUT`, `ERR_VALUE_UNAVAILABLE` | the validators (`cause` holds the underlying error) |
| `RegexTimeoutError` | `ERR_REGEX_TIMEOUT` (+ `timeoutMs`, `inputLength`) | helpers and pools |
| `RegexPoolError` | `ERR_REGEX_QUEUE_FULL`, `ERR_REGEX_QUEUE_TIMEOUT`, `ERR_REGEX_POOL_CLOSED`, `ERR_REGEX_WORKER_FAILED`, `ERR_REGEX_EXECUTION_FAILED` | async helpers and pools |

All codes are also available as constants in `codes` (for example `codes.VALUE_TIMEOUT`).
Invalid patterns throw `SyntaxError`; invalid options throw `TypeError` or `RangeError`.

### `defaults`

A frozen object with the default values listed above.

## Security model and limitations

- **This package protects against malicious input, not malicious patterns.** Patterns must be
  written by developers or come from trusted configuration. Never build a pattern from user
  input — use a fixed pattern, or escape the text first.
- **`node:vm` is not a security sandbox** and is not used as one: it is only used for its
  `timeout` option. The code it runs is a constant written by this package; the input is passed
  as data.
- **Sync mode still spends up to `timeoutMs` of main-thread CPU per malicious value.** An attacker
  sending many requests can degrade a service that uses only `regexTimeout()`. Use
  `regexTimeoutAsync()` on public endpoints, keep `timeoutMs` small, and add rate limiting.
- **Async mode bounds, but does not eliminate, the cost of an attack**: each timeout uses one
  worker for `timeoutMs` and restarts it. `size`, `maxQueue` and `maxWaitMs` keep resource usage
  and waiting time bounded, and everything fails closed.
- **A timeout is a mitigation, not a fix.** Prefer patterns without nested quantifiers or
  overlapping alternatives, test them with long non-matching inputs, and consider a linear-time
  engine such as [RE2](https://github.com/google/re2) for complex patterns (see
  [Alternatives](#alternatives-re2-and-v8s-linear-engine)).
- `maxLength` counts UTF-16 code units, not bytes or user-perceived characters.
- Requires `worker_threads` (Node.js). If you bundle your server (webpack, esbuild…), mark this
  package as external so that `lib/worker.js` stays available at runtime.

Further reading: OpenSSF's
[Correctly Using Regular Expressions for Secure Input Validation](https://best.openssf.org/Correctly-Using-Regular-Expressions)
and OWASP's
[ReDoS article](https://owasp.org/www-community/attacks/Regular_expression_Denial_of_Service_-_ReDoS).

## Security practices of this project

This project follows the [OpenSSF](https://openssf.org/) recommendations taught in the Linux
Foundation course *Developing Secure Software (LFD121)*: zero runtime dependencies, least privilege
in the code and in CI, actions pinned by commit SHA, CodeQL, OpenSSF Scorecard, the OpenSSF Best Practices badge (passing), Dependabot,
npm provenance (from 1.0.1), a security policy and a documented release process. See
[docs/SECURITY-PRACTICES.md](docs/SECURITY-PRACTICES.md) for the full mapping and
[docs/SECURITY-POLICIES.md](docs/SECURITY-POLICIES.md) for the policies on secrets, dependency and
static analysis findings, and VEX. The threat model (assets, trust boundaries, threats in and out of scope) is in
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md), and the argument that the security requirements are
met is in [docs/ASSURANCE-CASE.md](docs/ASSURANCE-CASE.md).

## Documentation for AI agents and auditors

**AI agents.** Instructions for AI coding agents are in [AGENTS.md](AGENTS.md), in the format
maintained by the Linux Foundation's [Agentic AI Foundation](https://agents.md/): project layout,
commands, rules, code style, testing, pull requests, releases and security. Claude Code reads
`AGENTS.md` since 2026-09-18 (version 2.1.277); [CLAUDE.md](CLAUDE.md) only says `See @AGENTS.md`,
for older versions, so every instruction stays in one portable place.

**Auditors.** Where to find the answers to the documentation checklist in
[0xkato (2024), *Get ready for an audit*](https://www.0xkato.xyz/Get-ready-for-an-audit/):

| Question | Answer in this repository |
| --- | --- |
| Are your code comments up to date? | The public API is documented with JSDoc in [`lib/index.d.ts`](lib/index.d.ts), whose usage `npm run test:types` type-checks from CommonJS and ESM. Implementation comments are in `lib/`. |
| Are there any third-party dependencies that the code relies on? | No runtime dependencies (checked by a test). Development only: `eslint`, `express`, `express-validator`, `fast-check`, `joi`, `typescript`, each approved by the maintainer in `.github/allowed-dependencies.json` (`npm run check:deps` rejects any other). See [Supply chain](docs/SECURITY-PRACTICES.md#2-supply-chain). |
| Is there a system architecture overview? | [Threat model, section 1](docs/THREAT-MODEL.md#1-system-context) (diagram) and [How this package solves it](#how-this-package-solves-it). |
| Have you mapped out the data flow and transaction lifecycle? | Data flow: the diagram in [section 1](docs/THREAT-MODEL.md#1-system-context) and the [trust boundaries](docs/THREAT-MODEL.md#4-trust-boundaries). Lifecycle of one validation: the five layers in [How this package solves it](#how-this-package-solves-it). Lifecycle of a release: [docs/RELEASING.md](docs/RELEASING.md). |
| Are access control mechanisms clearly outlined? | The library runs inside the host process and has no access control of its own. Who can change and publish it: [maintainer checklist](docs/SECURITY-PRACTICES.md#6-maintainer-checklist-settings-outside-the-repository) (2FA, `main` ruleset, `Npm` environment with manual approval, npm trusted publishing). |
| Have you done a risk assessment and threat model? | [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md): assets, actors, trust boundaries, threats with mitigations and tests, and what is in and out of scope. |
| Do you have a list of all known issues with explanations? | [Open items](docs/THREAT-MODEL.md#9-open-items), [past issues](docs/THREAT-MODEL.md#7-past-issues-grouped), [Security model and limitations](#security-model-and-limitations) and the [GitHub issues](https://github.com/Smejia11/express-validator-regex-timeout-sm/issues). |

Documentation written with AI is reviewed by the maintainer before it is merged, and is written
bottom-up (code and types, then `docs/`, then this README) so that each level builds on the one
below, as recommended by [Wheeler (2026)](https://openssf.org/blog/2026/01/05/ai-software-development-security-tips-and-the-future-part-2/).

## Used in

Projects by the same author that use the package, each with the problem it closed and tests that
failed before the change:

| Project | What it validates | How |
| --- | --- | --- |
| [ApiGateway](https://github.com/Smejia11/ApiGateway) ([#8](https://github.com/Smejia11/ApiGateway/pull/8)) | The `X-Request-Id` header, which is echoed in the response, forwarded to the services and written to the logs (CWE-117) | `regexTimeout()` called directly, without express-validator; a rejected id is replaced by a new UUID |
| [QueueApi](https://github.com/Smejia11/QueueApi) ([#5](https://github.com/Smejia11/QueueApi/pull/5)) | Queue, task and job names in the body and the route; the queue name was reflected, unbounded, in a 404 and the logs | `regexTimeout()` inside a Joi `custom` rule, so the project keeps Joi; error messages never repeat the value |

Both patterns are linear allowlists, so there the time limit is defence in depth: what the package
adds is the whole fail-closed policy (type, length before the regex, full match, messages without the
value) in one call.

## Compatibility

- Node.js ≥ 20 (tested in CI on 20, 22, 24 and 26 on Linux, and on 24 on macOS and Windows).
- express-validator ≥ 6 (tested with 7) and Express 4 or 5 (tested with 5).
- CommonJS (`require`) and ES modules (`import`). Both entry points share the same
  implementation, so `instanceof` checks and the default pool are the same from both.
- TypeScript types for both entry points, with no dependency on `@types/node` or express-validator's types.

## Contributing, security policy and license

- Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Roles and access:
  [GOVERNANCE.md](GOVERNANCE.md). Plans for the next year: [ROADMAP.md](ROADMAP.md).
- Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
- [MIT](LICENSE) © Santiago Mejía Oquendo

'use strict';

// Property-based fuzz tests with fast-check. Unlike the seeded differential
// tests in test/unit, fast-check generates the patterns, inputs, options and
// request metadata itself, and shrinks any failure to a minimal example.
//
// The properties follow the secure-development practices the project is
// built on (input validation by allowlist, ReDoS, information leaks through
// errors and logs, log injection, prototype pollution); each block names the
// threat-model entry it exercises (docs/THREAT-MODEL.md).
//
// These tests need the dev dependencies (`npm ci`), so they are not part of
// `npm test`. Run them with `npm run test:fuzz`.
//
// Environment variables:
//   FUZZ_RUNS_FACTOR  multiplies every numRuns (default 1). The weekly
//                     workflow uses a larger factor for a longer search.
//   FUZZ_SEED         replays a run: fast-check prints the seed of a failure.

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const {
  regexTimeout,
  regexTimeoutAsync,
  testWithTimeout,
  testWithTimeoutAsync,
  createRegexWorkerPool,
  codes,
  RegexTimeoutError,
  RegexValidationError,
} = require('../../lib/index.js');
const { EVIL_PATTERN, evilInput, ticksWhile } = require('../helpers');

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const RUNS_FACTOR = process.env.FUZZ_RUNS_FACTOR === undefined ? 1 : Number(process.env.FUZZ_RUNS_FACTOR);
if (!(RUNS_FACTOR > 0) || !Number.isFinite(RUNS_FACTOR)) {
  throw new RangeError('FUZZ_RUNS_FACTOR must be a positive number');
}
if (process.env.FUZZ_SEED !== undefined) {
  const seed = Number(process.env.FUZZ_SEED);
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError('FUZZ_SEED must be an integer');
  }
  fc.configureGlobal({ seed });
}

function runs(n) {
  return Math.max(1, Math.round(n * RUNS_FACTOR));
}

// A generous timeout: the differential patterns are small and the inputs
// short, so a timeout there would be a bug, not a slow pattern.
const TIMEOUT_MS = 1000;
// Margin over timeoutMs for the time a timed-out call may take: the vm
// context and worker restart cost a few milliseconds, CI runners are noisy.
const TIMING_SLACK_MS = 1000;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const ALPHABET = ['a', 'b', 'c', 'A', '0', '9', '.', '-', ' ', 'ñ', '\n', 'e\u0301', '\ud83d\ude00'];

const inputArb = fc.oneof(
  fc.array(fc.constantFrom(...ALPHABET), { maxLength: 12 }).map((chars) => chars.join('')),
  // Any UTF-16 code unit sequence, lone surrogates included.
  fc.string({ unit: 'binary', maxLength: 12 }),
);

const atomArb = fc.constantFrom('a', 'b', 'c', '.', '[ab]', '[^a]', '\\d', '\\w', '\\s', '-');
const atomQuantifierArb = fc.constantFrom('', '', '?', '*', '+', '{0,2}', '{1,3}');
// Groups only get `?` or nothing: a `*`, `+` or `{n,m}` on a group that
// already contains a quantifier is catastrophic backtracking. The library
// would (correctly) time out, but the native RegExp used as the reference
// below has no timeout and would hang the test run. Catastrophic patterns
// have their own properties further down.
const groupQuantifierArb = fc.constantFrom('', '?');

// A small regular expression grammar: atoms, groups, concatenation,
// alternation and quantifiers. Every generated source is valid, and its
// worst case stays polynomial on the short inputs used here.
const { pattern: patternArb } = fc.letrec((tie) => ({
  pattern: fc.oneof(
    { maxDepth: 3, depthSize: 'small', withCrossShrink: true },
    tie('term'),
    fc.tuple(tie('term'), tie('pattern')).map(([a, b]) => `${a}|${b}`),
  ),
  term: fc.array(tie('factor'), { minLength: 1, maxLength: 4 }).map((parts) => parts.join('')),
  factor: fc.oneof(
    { maxDepth: 3, depthSize: 'small', withCrossShrink: true },
    fc.tuple(atomArb, atomQuantifierArb).map(([a, q]) => a + q),
    fc.tuple(tie('pattern'), groupQuantifierArb).map(([p, q]) => `(?:${p})${q}`),
  ),
}));

// Random inputs almost never match a random pattern, so half of the inputs
// are generated *from* the pattern: both the accept and the reject paths are
// exercised (checked by the coverage assertion in the first property).
//
// fc.stringMatching() is slow on wide classes such as [^a] and "." under a
// quantifier, so it works on a narrowed copy of the pattern: each wide atom is
// replaced by a class that matches a subset of it, so every generated string
// still matches the original pattern.
function narrowForGeneration(source) {
  return source.replaceAll('[^a]', '[bc0-9]').replaceAll('.', '[abc .-]');
}

const patternAndInputArb = patternArb.chain((source) =>
  fc.tuple(
    fc.constant(source),
    fc.oneof(inputArb, fc.stringMatching(new RegExp(`^(?:${narrowForGeneration(source)})$`), { size: 'xsmall' })),
  ),
);

const flagsArb = fc.constantFrom('', 'i', 's', 'u', 'is', 'iu');

// Catastrophic backtracking families (CWE-1333). With fullMatch, every one
// of them backtracks exponentially on "cccc…c!" (checked: all time out at
// 25 characters with a 20 ms budget).
const EVIL_FAMILIES = ['(c+)+', '(c*)*', '(c|c)+', '(c+)*', '(?:c+)+', '(c|c?)+', '(c*c*)+', '(?:c|c)*', '(c+c+)+', '((c+)+)+'];
const evilCaseArb = fc
  .record({
    family: fc.constantFrom(...EVIL_FAMILIES),
    char: fc.constantFrom('a', 'x', '1'),
    flags: fc.constantFrom('', 'i', 'u'),
    length: fc.integer({ min: 25, max: 40 }),
    timeoutMs: fc.integer({ min: 5, max: 40 }),
  })
  .map(({ family, char, flags, length, timeoutMs }) => ({
    source: family.replaceAll('c', char),
    flags,
    input: `${char.repeat(length)}!`,
    timeoutMs,
  }));

// Type confusion (CWE-843): values that a lax validator would coerce to a
// string the pattern accepts. The pattern used with them accepts anything,
// so only the type check can reject them.
const coercionArb = fc.string({ maxLength: 20 }).chain((text) =>
  fc.constantFrom(
    [text],
    [text, text],
    // eslint-disable-next-line no-new-wrappers -- a boxed string is the point
    new String(text),
    { toString: () => text },
    { valueOf: () => text },
    { [Symbol.toPrimitive]: () => text },
    Buffer.from(text),
    { 0: text, length: 1 },
  ),
);

// Anything that is not a primitive string: what a client can send as JSON or
// in a query string (?a=1&a=2 gives an array), plus other JavaScript values.
const nonStringArb = fc.oneof(
  fc
    .anything({
      withBoxedValues: true,
      withMap: true,
      withSet: true,
      withBigInt: true,
      withDate: true,
      withTypedArray: true,
      withSparseArray: true,
      withNullPrototype: true,
      withObjectString: true,
    })
    .filter((value) => typeof value !== 'string'),
  coercionArb,
);

const UNSAFE_CHARS = [
  '\n', '\r', '\t', '\u0000', '\u001b', '\u007f', '\u0085', '\u009b', '\u061c', '\u200e', '\u200f',
  '\u2028', '\u2029', '\u202a', '\u202e', '\u2066', '\u2069',
];
const metaTextArb = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 260 }),
  fc.string({ unit: 'grapheme', maxLength: 60 }),
  fc
    .array(
      fc.constantFrom('a', ' ', '\\', '\\\\', '\\u000a', '\\u2028', 'u', '0', 'a', '\ud83d\ude00', '\ud83d', ...UNSAFE_CHARS),
      { maxLength: 250 },
    )
    .map((parts) => parts.join('')),
);

// The forgery attempt against log escaping: the same text with every unsafe
// character replaced by the *literal* text of its escape sequence.
function literalEscapes(text) {
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  return text.replace(/[\\\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (ch) =>
    ch === '\\' ? '\\\\' : `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const metaPairArb = metaTextArb.chain((path) =>
  fc.tuple(fc.constant(path), fc.oneof(metaTextArb, fc.constant(literalEscapes(path)))),
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Same character class the library escapes in meta.path / meta.location.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_OR_BACKSLASH = /[\\\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const TRUNCATED_SUFFIX = /\.\.\.\[truncated, (\d+) chars\]$/;
const MAX_META_LENGTH = 200;

function unescapeMeta(text) {
  return text.replace(/\\(\\|u[0-9a-f]{4})/g, (_, seq) =>
    seq === '\\' ? '\\' : String.fromCharCode(Number.parseInt(seq.slice(1), 16)),
  );
}

function nativeTest(source, flags, fullMatch, input) {
  const wrapped = fullMatch ? `^(?:${source})$` : source;
  return new RegExp(wrapped, flags).test(input);
}

function assertValidationError(err, code) {
  assert.ok(err instanceof RegexValidationError, `expected RegexValidationError, got ${err}`);
  assert.equal(err.code, code);
  return true;
}

/** Everything an error exposes that could end up in a response or a log. */
function errorSurface(err) {
  return [err.message, err.stack, JSON.stringify(err), JSON.stringify(Object.entries(err))].join('\n');
}

function assertNoLeak(text, input) {
  assert.ok(!text.includes(input), 'the input leaked');
}

// ---------------------------------------------------------------------------
// T11: same answer as the native engine
// ---------------------------------------------------------------------------

describe('fuzz: same answer as the native RegExp engine (T11)', () => {
  const pool = createRegexWorkerPool({ size: 2 });
  after(() => pool.close());

  it('testWithTimeout() (node:vm) matches RegExp for generated patterns', () => {
    let accepted = 0;
    let rejected = 0;
    fc.assert(
      fc.property(patternAndInputArb, flagsArb, fc.boolean(), ([source, input], flags, fullMatch) => {
        const expected = nativeTest(source, flags, fullMatch, input);
        const actual = testWithTimeout(source, input, { timeoutMs: TIMEOUT_MS, flags, fullMatch });
        assert.equal(actual, expected);
        if (actual) accepted += 1;
        else rejected += 1;
      }),
      { numRuns: runs(400) },
    );
    // Test the test: a generator that only ever produced rejections would
    // make this property pass without checking much.
    const total = accepted + rejected;
    assert.ok(accepted >= total * 0.1, `only ${accepted}/${total} generated cases matched`);
    assert.ok(rejected >= total * 0.1, `only ${rejected}/${total} generated cases did not match`);
  });

  it('testWithTimeoutAsync() (worker pool) matches RegExp for generated patterns', async () => {
    await fc.assert(
      fc.asyncProperty(patternAndInputArb, flagsArb, fc.boolean(), async ([source, input], flags, fullMatch) => {
        const expected = nativeTest(source, flags, fullMatch, input);
        const actual = await testWithTimeoutAsync(source, input, { timeoutMs: TIMEOUT_MS, flags, fullMatch, pool });
        assert.equal(actual, expected);
      }),
      { numRuns: runs(120) },
    );
  });

  it('the sync and async validators accept exactly what RegExp accepts', async () => {
    await fc.assert(
      fc.asyncProperty(patternAndInputArb, async ([source, input]) => {
        const expected = nativeTest(source, '', true, input);
        const sync = regexTimeout(source, { timeoutMs: TIMEOUT_MS });
        const asyncValidator = regexTimeoutAsync(source, { timeoutMs: TIMEOUT_MS, pool });
        if (expected) {
          assert.equal(sync(input, {}), true);
          assert.equal(await asyncValidator(input, {}), true);
        } else {
          assert.throws(() => sync(input, {}), (err) => assertValidationError(err, codes.VALUE_NO_MATCH));
          await assert.rejects(asyncValidator(input, {}), (err) => assertValidationError(err, codes.VALUE_NO_MATCH));
        }
      }),
      { numRuns: runs(120) },
    );
  });
});

// ---------------------------------------------------------------------------
// T7: input validation by allowlist (type and length)
// ---------------------------------------------------------------------------

describe('fuzz: fail-closed input checks (T7)', () => {
  const pool = createRegexWorkerPool({ size: 1 });
  after(() => pool.close());

  it('rejects every non-string value with ERR_VALUE_NOT_STRING, even when its coercion would match', async () => {
    // Accepts any string: only the type check stands between the value and "valid".
    const sync = regexTimeout('[\\s\\S]*');
    const asyncValidator = regexTimeoutAsync('[\\s\\S]*', { pool });
    await fc.assert(
      fc.asyncProperty(nonStringArb, async (value) => {
        assert.throws(() => sync(value, {}), (err) => assertValidationError(err, codes.VALUE_NOT_STRING));
        await assert.rejects(asyncValidator(value, {}), (err) => assertValidationError(err, codes.VALUE_NOT_STRING));
        assert.throws(() => testWithTimeout('[\\s\\S]*', value), TypeError);
      }),
      { numRuns: runs(300) },
    );
  });

  it('rejects strings longer than maxLength with ERR_VALUE_TOO_LONG, before any regex runs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 64 }),
        fc.string({ unit: 'binary', minLength: 1, maxLength: 64 }),
        async (maxLength, extra) => {
          const value = 'a'.repeat(maxLength) + extra;
          // The pattern would accept the value, and it is catastrophic: if the
          // regex ran first, the result would be a timeout, not "too long".
          const pattern = '(?:[\\s\\S]+)+$|[\\s\\S]*';
          const sync = regexTimeout(pattern, { maxLength, timeoutMs: 5 });
          const asyncValidator = regexTimeoutAsync(pattern, { maxLength, timeoutMs: 5, pool });
          assert.throws(() => sync(value, {}), (err) => assertValidationError(err, codes.VALUE_TOO_LONG));
          await assert.rejects(asyncValidator(value, {}), (err) => assertValidationError(err, codes.VALUE_TOO_LONG));
        },
      ),
      { numRuns: runs(100) },
    );
  });

  it('accepts values exactly at maxLength (no off-by-one)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), (maxLength) => {
        const validator = regexTimeout('a*', { maxLength });
        assert.equal(validator('a'.repeat(maxLength), {}), true);
      }),
      { numRuns: runs(50) },
    );
  });
});

// ---------------------------------------------------------------------------
// T1-T3: ReDoS (CWE-1333, CWE-400)
// ---------------------------------------------------------------------------

describe('fuzz: catastrophic patterns are cut off (ReDoS)', () => {
  it('sync: every catastrophic case times out within timeoutMs plus a small margin', () => {
    fc.assert(
      fc.property(evilCaseArb, ({ source, flags, input, timeoutMs }) => {
        let info;
        const validator = regexTimeout(source, {
          flags,
          timeoutMs,
          onTimeout: (eventInfo) => {
            info = eventInfo;
          },
        });
        const start = process.hrtime.bigint();
        assert.throws(() => validator(input, {}), (err) => assertValidationError(err, codes.VALUE_TIMEOUT));
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        assert.ok(ms < timeoutMs + TIMING_SLACK_MS, `took ${ms.toFixed(1)} ms with timeoutMs ${timeoutMs}`);

        assert.ok(info !== undefined, 'onTimeout was not called');
        assert.equal(info.code, codes.VALUE_TIMEOUT);
        assert.equal(info.inputLength, input.length);
        assert.equal(info.timeoutMs, timeoutMs);
        assertNoLeak(JSON.stringify(info), input);

        assert.throws(
          () => testWithTimeout(source, input, { flags, timeoutMs }),
          (err) => err instanceof RegexTimeoutError && err.code === codes.REGEX_TIMEOUT,
        );
      }),
      { numRuns: runs(25) },
    );
  });

  it('async: the event loop keeps running while a catastrophic pattern is evaluated', async () => {
    const pool = createRegexWorkerPool({ size: 1 });
    try {
      await fc.assert(
        fc.asyncProperty(evilCaseArb, async ({ source, flags, input }) => {
          const validator = regexTimeoutAsync(source, { flags, timeoutMs: 60, pool });
          const promise = validator(input, {});
          const ticks = await ticksWhile(promise, 5);
          await assert.rejects(promise, (err) => assertValidationError(err, codes.VALUE_TIMEOUT));
          // A blocked loop would give 0 ticks; 60 ms at 5 ms gives about 12.
          assert.ok(ticks >= 2, `the event loop only ticked ${ticks} times`);
        }),
        { numRuns: runs(8) },
      );
    } finally {
      await pool.close();
    }
  });

  it('async: timeouts never corrupt concurrent or later evaluations', async () => {
    const pool = createRegexWorkerPool({ size: 2, maxWaitMs: 10_000 });
    const opArb = fc.oneof(
      evilCaseArb.map((evil) => ({ kind: 'evil', ...evil })),
      patternAndInputArb.map(([source, input]) => ({ kind: 'benign', source, input })),
    );
    try {
      await fc.assert(
        fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 8 }), async (ops) => {
          const results = await Promise.allSettled(
            ops.map((op) =>
              op.kind === 'evil'
                ? testWithTimeoutAsync(op.source, op.input, { flags: op.flags, timeoutMs: 30, pool })
                : testWithTimeoutAsync(op.source, op.input, { timeoutMs: TIMEOUT_MS, pool }),
            ),
          );
          results.forEach((result, i) => {
            const op = ops[i];
            if (op.kind === 'evil') {
              assert.equal(result.status, 'rejected');
              assert.equal(result.reason.code, codes.REGEX_TIMEOUT);
            } else {
              assert.equal(result.status, 'fulfilled', String(result.reason));
              assert.equal(result.value, nativeTest(op.source, '', true, op.input));
            }
          });
        }),
        { numRuns: runs(15) },
      );
    } finally {
      await pool.close();
    }
  });

  it('regression: the pattern the fuzzer generated in its first version times out', () => {
    // Found by an earlier version of the differential grammar (nested
    // quantifiers); native RegExp ran for minutes on it.
    const source = '(?:a|(?:a)|(?:.{0,2}a{0,2}|(?:[^a]*b?.?))|a{0,2})+-|a';
    const input = 'Abacb.bñaa';
    const validator = regexTimeout(source, { timeoutMs: 50 });
    assert.throws(() => validator(input, {}), (err) => assertValidationError(err, codes.VALUE_TIMEOUT));
  });
});

// ---------------------------------------------------------------------------
// T15, T16: no information leaks through errors (CWE-209, CWE-532)
// ---------------------------------------------------------------------------

describe('fuzz: errors never contain the input (T15)', () => {
  const pool = createRegexWorkerPool({ size: 1 });
  after(() => pool.close());

  it('no-match and too-long errors, sync and async', async () => {
    const validators = [
      regexTimeout('(?!)'),
      regexTimeout('[\\s\\S]*', { maxLength: 4 }),
      regexTimeoutAsync('(?!)', { pool }),
      regexTimeoutAsync('[\\s\\S]*', { maxLength: 4, pool }),
    ];
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: 'grapheme', minLength: 8, maxLength: 80 }), async (input) => {
        for (const validator of validators) {
          let caught;
          try {
            await validator(input, {});
          } catch (err) {
            caught = err;
          }
          assert.ok(caught instanceof RegexValidationError);
          assertNoLeak(errorSurface(caught), input);
        }
      }),
      { numRuns: runs(150) },
    );
  });
});

// ---------------------------------------------------------------------------
// Option validation and prototype pollution (CWE-1321)
// ---------------------------------------------------------------------------

const OPTION_KEYS = ['timeoutMs', 'maxLength', 'flags', 'fullMatch', 'messages', 'onTimeout', 'onUnavailable'];

describe('fuzz: option validation', () => {
  const optionValueArb = fc.oneof(
    fc.anything(),
    fc.integer({ min: -10, max: 70000 }),
    fc.constantFrom(0, 1, 60000, 60001, -0, 0.5, Number.NaN, Infinity, 2 ** 53, '50', null),
    fc.constantFrom('', 'i', 'g', 'y', 'm', 'ii', 'x', 'su', 'd', 'v', 'uv'),
    fc.boolean(),
  );
  const optionsArb = fc.dictionary(fc.constantFrom(...OPTION_KEYS, 'unknown', '__proto__', 'constructor'), optionValueArb, {
    maxKeys: 4,
  });

  it('either builds a validator or throws TypeError, RangeError or SyntaxError', () => {
    fc.assert(
      fc.property(optionsArb, (options) => {
        let validator;
        try {
          validator = regexTimeout('a', options);
        } catch (err) {
          assert.ok(
            err instanceof TypeError || err instanceof RangeError || err instanceof SyntaxError,
            `unexpected error type: ${err && err.name}`,
          );
          return;
        }
        assert.equal(typeof validator, 'function');
        // Whatever was accepted, the validator answers with true or a
        // RegexValidationError, never with an unexpected exception.
        try {
          assert.equal(validator('a', {}), true);
        } catch (err) {
          assert.ok(err instanceof RegexValidationError, `unexpected error: ${err}`);
        }
      }),
      { numRuns: runs(300) },
    );
  });

  it('takes a snapshot of the options: each getter is read once and later values change nothing (T10)', () => {
    const optionsArb = fc.record({
      timeoutMs: fc.integer({ min: 20, max: 1000 }),
      maxLength: fc.integer({ min: 0, max: 30 }),
      fullMatch: fc.boolean(),
      flags: fc.constantFrom('', 'i', 's'),
      noMatch: fc.constantFrom('Invalid format', 'Formato no valido'),
    });
    // What an attacker who controls the options object after creation would
    // switch to (CWE-367): no time limit to speak of, no length limit, search
    // instead of full match, stateful flags, another message.
    const later = (snapshot) => ({
      timeoutMs: 1,
      maxLength: Number.MAX_SAFE_INTEGER,
      fullMatch: !snapshot.fullMatch,
      flags: 'gy',
      noMatch: 'changed after creation',
    });
    const inputsArb = fc.array(fc.string({ unit: fc.constantFrom('a', 'A', 'b', ' ', '\n'), maxLength: 40 }), {
      minLength: 1,
      maxLength: 5,
    });
    const outcome = (validator, value) => {
      try {
        return String(validator(value, {}));
      } catch (err) {
        return `${err.code}: ${err.message}`;
      }
    };

    fc.assert(
      fc.property(optionsArb, inputsArb, (snapshot, inputs) => {
        const reads = {};
        const swap = later(snapshot);
        const getter = (target, key) =>
          Object.defineProperty(target, key, {
            enumerable: true,
            get() {
              reads[key] = (reads[key] ?? 0) + 1;
              return reads[key] === 1 ? snapshot[key] : swap[key];
            },
          });
        const live = {};
        for (const key of ['timeoutMs', 'maxLength', 'fullMatch', 'flags']) getter(live, key);
        live.messages = getter({}, 'noMatch');

        const validator = regexTimeout('[a-z]+', live);
        const reference = regexTimeout('[a-z]+', {
          timeoutMs: snapshot.timeoutMs,
          maxLength: snapshot.maxLength,
          fullMatch: snapshot.fullMatch,
          flags: snapshot.flags,
          messages: { noMatch: snapshot.noMatch },
        });
        for (const value of inputs) {
          assert.equal(outcome(validator, value), outcome(reference, value));
        }
        for (const key of ['timeoutMs', 'maxLength', 'fullMatch', 'flags', 'noMatch']) {
          assert.equal(reads[key], 1, `${key} was read ${reads[key]} times`);
        }
      }),
      { numRuns: runs(200) },
    );
  });

  it('ignores options inherited from a polluted Object.prototype', () => {
    const pollutionArb = fc.dictionary(
      fc.constantFrom(...OPTION_KEYS, 'notString', 'tooLong', 'noMatch', 'timeout'),
      fc.constantFrom(0, -1, 1, 'g', 'm', 'y', false, true, null, () => {
        throw new Error('polluted hook called');
      }),
      { minKeys: 1, maxKeys: 5 },
    );
    fc.assert(
      fc.property(pollutionArb, (pollution) => {
        const keys = Object.keys(pollution);
        try {
          for (const key of keys) {
            // eslint-disable-next-line no-extend-native -- simulating prototype pollution
            Object.defineProperty(Object.prototype, key, { value: pollution[key], configurable: true, writable: true });
          }
          const validator = regexTimeout('[a-z]+', {});
          // The secure defaults still apply: full match, maxLength 1000, type check.
          assert.equal(validator('abc', {}), true);
          assert.throws(() => validator('abc\n', {}), (err) => assertValidationError(err, codes.VALUE_NO_MATCH));
          assert.throws(() => validator('ab1', {}), (err) => assertValidationError(err, codes.VALUE_NO_MATCH));
          assert.throws(() => validator('a'.repeat(1001), {}), (err) => assertValidationError(err, codes.VALUE_TOO_LONG));
          assert.throws(() => validator(['abc'], {}), (err) => assertValidationError(err, codes.VALUE_NOT_STRING));
        } finally {
          for (const key of keys) {
            delete Object.prototype[key];
          }
        }
      }),
      { numRuns: runs(60) },
    );
  });
});

// ---------------------------------------------------------------------------
// T17: request metadata passed to the hooks is safe to log (CWE-117)
// ---------------------------------------------------------------------------

/** Checks what a hook received in info.path / info.location (T17). */
function assertSafeMeta(info, path, location, input) {
  assertNoLeak(JSON.stringify(info), input);
  for (const [original, logged] of [
    [path, info.path],
    [location, info.location],
  ]) {
    assert.equal(typeof logged, 'string');
    // One log line, no visual reordering (Trojan Source, CVE-2021-42574).
    assert.ok(!UNSAFE.test(logged), 'an unsafe character was not escaped');

    const suffix = TRUNCATED_SUFFIX.exec(logged);
    const body = suffix === null ? logged : logged.slice(0, suffix.index);
    const recovered = unescapeMeta(body);

    if (suffix === null) {
      assert.ok(original.length <= MAX_META_LENGTH);
      assert.equal(recovered, original);
    } else {
      assert.ok(original.length > MAX_META_LENGTH);
      assert.equal(Number(suffix[1]), original.length);
      assert.ok(original.startsWith(recovered));
      assert.ok(recovered.length >= MAX_META_LENGTH - 1 && recovered.length <= MAX_META_LENGTH);
      // Truncation never leaves half of a surrogate pair at the end.
      const last = recovered.charCodeAt(recovered.length - 1);
      assert.ok(!(last >= 0xd800 && last <= 0xdbff) || original.charCodeAt(recovered.length) < 0xdc00 || original.charCodeAt(recovered.length) > 0xdfff);
    }
    if (!UNSAFE_OR_BACKSLASH.test(original) && original.length <= MAX_META_LENGTH) {
      assert.equal(logged, original);
    }
  }

  // Injective: a client cannot make two different values log the same
  // way, e.g. by sending the literal text "\u000a" instead of a newline.
  if (path !== location && path.length <= MAX_META_LENGTH && location.length <= MAX_META_LENGTH) {
    assert.notEqual(info.path, info.location);
  }
}

describe('fuzz: request metadata passed to the hooks is safe to log (T17)', () => {
  it('escapes control and bidi characters, cannot be forged, stays recoverable and is capped', () => {
    let info;
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 5,
      onTimeout: (eventInfo) => {
        info = eventInfo;
      },
    });
    const input = evilInput(40);

    fc.assert(
      fc.property(metaPairArb, ([path, location]) => {
        info = undefined;
        assert.throws(() => validator(input, { path, location }), (err) => assertValidationError(err, codes.VALUE_TIMEOUT));
        assert.ok(info !== undefined, 'onTimeout was not called');
        assertNoLeak(JSON.stringify(info), input);

        assertSafeMeta(info, path, location, input);
      }),
      { numRuns: runs(80) },
    );
  });

  it('does the same for onUnavailable (closed pool)', async () => {
    const pool = createRegexWorkerPool({ size: 1 });
    await pool.close();
    let info;
    const validator = regexTimeoutAsync('[a-z]+', {
      pool,
      onUnavailable: (eventInfo) => {
        info = eventInfo;
      },
    });
    const input = 'secretvalue';

    await fc.assert(
      fc.asyncProperty(metaPairArb, async ([path, location]) => {
        info = undefined;
        await assert.rejects(validator(input, { path, location }), (err) =>
          assertValidationError(err, codes.VALUE_UNAVAILABLE),
        );
        assert.ok(info !== undefined, 'onUnavailable was not called');
        assert.equal(info.code, codes.VALUE_UNAVAILABLE);
        assertSafeMeta(info, path, location, input);
      }),
      { numRuns: runs(80) },
    );
  });
});

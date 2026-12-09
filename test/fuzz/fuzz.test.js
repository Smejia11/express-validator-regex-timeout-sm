'use strict';

// Property-based fuzz tests with fast-check. Unlike the seeded differential
// tests in test/unit, fast-check generates the patterns, inputs, options and
// request metadata itself, and shrinks any failure to a minimal example.
//
// These tests need the dev dependencies (`npm ci`), so they are not part of
// `npm test`. Run them with `npm run test:fuzz`.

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
  RegexValidationError,
} = require('../../lib/index.js');
const { EVIL_PATTERN, evilInput } = require('../helpers');

// A generous timeout: these patterns are small and the inputs short, so a
// timeout here would be a bug, not a slow pattern.
const TIMEOUT_MS = 1000;
const NUM_RUNS = 300;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const ALPHABET = ['a', 'b', 'c', 'A', '0', '9', '.', '-', ' ', 'ñ', '\n'];

const inputArb = fc
  .array(fc.constantFrom(...ALPHABET), { maxLength: 12 })
  .map((chars) => chars.join(''));

const atomArb = fc.constantFrom('a', 'b', 'c', '.', '[ab]', '[^a]', '\\d', '\\w', '\\s', '-');
const atomQuantifierArb = fc.constantFrom('', '', '?', '*', '+', '{0,2}', '{1,3}');
// Groups only get `?` or nothing: a `*`, `+` or `{n,m}` on a group that
// already contains a quantifier is catastrophic backtracking. The library
// would (correctly) time out, but the native RegExp used as the reference
// below has no timeout and would hang the test run.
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

const flagsArb = fc.constantFrom('', 'i', 's', 'u', 'is', 'iu');

// Anything that is not a string: what a client can send as JSON or in a query
// string (?a=1&a=2 gives an array), plus other JavaScript values.
const nonStringArb = fc.anything().filter((value) => typeof value !== 'string');

const metaTextArb = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 260 }),
  fc.string({ unit: 'grapheme', maxLength: 60 }),
  fc
    .array(
      fc.constantFrom('a', '\\', '\n', '\r', '\u0000', '\u001b', '\u007f', '\u0085', '\u061c',
        '\u200e', '\u2028', '\u2029', '\u202e', '\u2066', '\u2069', '\ud83d\ude00'),
      { maxLength: 250 },
    )
    .map((chars) => chars.join('')),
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

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('fuzz: same answer as the native RegExp engine', () => {
  const pool = createRegexWorkerPool({ size: 2 });
  after(() => pool.close());

  it('testWithTimeout() (node:vm) matches RegExp for generated patterns', () => {
    fc.assert(
      fc.property(patternArb, flagsArb, fc.boolean(), inputArb, (source, flags, fullMatch, input) => {
        const expected = nativeTest(source, flags, fullMatch, input);
        const actual = testWithTimeout(source, input, { timeoutMs: TIMEOUT_MS, flags, fullMatch });
        assert.equal(actual, expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('testWithTimeoutAsync() (worker pool) matches RegExp for generated patterns', async () => {
    await fc.assert(
      fc.asyncProperty(patternArb, flagsArb, fc.boolean(), inputArb, async (source, flags, fullMatch, input) => {
        const expected = nativeTest(source, flags, fullMatch, input);
        const actual = await testWithTimeoutAsync(source, input, {
          timeoutMs: TIMEOUT_MS,
          flags,
          fullMatch,
          pool,
        });
        assert.equal(actual, expected);
      }),
      { numRuns: 100 },
    );
  });

  it('the sync and async validators accept exactly what RegExp accepts', async () => {
    await fc.assert(
      fc.asyncProperty(patternArb, inputArb, async (source, input) => {
        const expected = nativeTest(source, '', true, input);
        const sync = regexTimeout(source, { timeoutMs: TIMEOUT_MS });
        const asyncValidator = regexTimeoutAsync(source, { timeoutMs: TIMEOUT_MS, pool });
        if (expected) {
          assert.equal(sync(input, {}), true);
          assert.equal(await asyncValidator(input, {}), true);
        } else {
          assert.throws(() => sync(input, {}), (err) => assertValidationError(err, codes.VALUE_NO_MATCH));
          await assert.rejects(asyncValidator(input, {}), (err) =>
            assertValidationError(err, codes.VALUE_NO_MATCH),
          );
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('fuzz: fail-closed input checks', () => {
  const pool = createRegexWorkerPool({ size: 1 });
  after(() => pool.close());

  it('rejects every non-string value with ERR_VALUE_NOT_STRING', async () => {
    const sync = regexTimeout('.*');
    const asyncValidator = regexTimeoutAsync('.*', { pool });
    await fc.assert(
      fc.asyncProperty(nonStringArb, async (value) => {
        assert.throws(() => sync(value, {}), (err) => assertValidationError(err, codes.VALUE_NOT_STRING));
        await assert.rejects(asyncValidator(value, {}), (err) =>
          assertValidationError(err, codes.VALUE_NOT_STRING),
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('rejects strings longer than maxLength with ERR_VALUE_TOO_LONG, before any regex runs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 64 }),
        fc.string({ unit: 'binary', minLength: 1, maxLength: 64 }),
        async (maxLength, extra) => {
          const value = 'a'.repeat(maxLength) + extra;
          fc.pre(value.length > maxLength);
          // The pattern would accept the value: only the length check can reject it.
          const sync = regexTimeout('[\\s\\S]*', { maxLength });
          const asyncValidator = regexTimeoutAsync('[\\s\\S]*', { maxLength, pool });
          assert.throws(() => sync(value, {}), (err) => assertValidationError(err, codes.VALUE_TOO_LONG));
          await assert.rejects(asyncValidator(value, {}), (err) =>
            assertValidationError(err, codes.VALUE_TOO_LONG),
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it('never puts the input in the error message', () => {
    const noMatch = regexTimeout('(?!)');
    const tooLong = regexTimeout('[\\s\\S]*', { maxLength: 4 });
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', minLength: 8, maxLength: 80 }), (input) => {
        for (const validator of [noMatch, tooLong]) {
          let caught;
          try {
            validator(input, {});
          } catch (err) {
            caught = err;
          }
          assert.ok(caught instanceof RegexValidationError);
          assert.ok(!caught.message.includes(input), 'the error message contains the input');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('fuzz: option validation', () => {
  const optionValueArb = fc.oneof(
    fc.anything(),
    fc.integer({ min: -10, max: 70000 }),
    fc.constantFrom('', 'i', 'g', 'y', 'm', 'ii', 'x', 'su'),
    fc.boolean(),
  );
  const optionsArb = fc.dictionary(
    fc.constantFrom('timeoutMs', 'maxLength', 'flags', 'fullMatch', 'messages', 'onTimeout', 'unknown'),
    optionValueArb,
    { maxKeys: 4 },
  );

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
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('fuzz: request metadata passed to onTimeout is safe to log', () => {
  it('escapes control and bidi characters, keeps the text recoverable and caps the length', () => {
    let info;
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 5,
      onTimeout: (eventInfo) => {
        info = eventInfo;
      },
    });
    const input = evilInput(40);

    fc.assert(
      fc.property(metaTextArb, metaTextArb, (path, location) => {
        info = undefined;
        assert.throws(() => validator(input, { path, location }), (err) =>
          assertValidationError(err, codes.VALUE_TIMEOUT),
        );
        assert.ok(info !== undefined, 'onTimeout was not called');
        assert.ok(!JSON.stringify(info).includes(input), 'info contains the input');

        for (const [original, logged] of [
          [path, info.path],
          [location, info.location],
        ]) {
          assert.equal(typeof logged, 'string');
          assert.ok(!UNSAFE.test(logged), 'an unsafe character was not escaped');

          const suffix = TRUNCATED_SUFFIX.exec(logged);
          const body = suffix === null ? logged : logged.slice(0, suffix.index);
          const recovered = unescapeMeta(body);

          if (suffix === null) {
            assert.ok(original.length <= 200);
            assert.equal(recovered, original);
          } else {
            assert.ok(original.length > 200);
            assert.equal(Number(suffix[1]), original.length);
            assert.ok(original.startsWith(recovered));
            assert.ok(recovered.length >= 199 && recovered.length <= 200);
          }
          if (!UNSAFE_OR_BACKSLASH.test(original) && original.length <= 200) {
            assert.equal(logged, original);
          }
        }
      }),
      { numRuns: 60 },
    );
  });
});

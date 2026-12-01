'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  regexTimeout,
  codes,
  RegexValidationError,
  RegexTimeoutError,
} = require('../../lib/index.js');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { EVIL_PATTERN, evilInput, elapsed, delay } = require('../helpers');

function rejectionOf(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  assert.fail('expected the validator to throw');
}

describe('regexTimeout() — synchronous validator', () => {
  it('returns true when the value matches', () => {
    const validator = regexTimeout(/[a-z0-9_]{3,16}/);
    assert.equal(validator('john_doe'), true);
  });

  it('throws a RegexValidationError when the value does not match', () => {
    const err = rejectionOf(() => regexTimeout(/[a-z]+/)('John!'));
    assert.ok(err instanceof RegexValidationError);
    assert.equal(err.code, codes.VALUE_NO_MATCH);
    assert.equal(err.message, 'Value has an invalid format');
  });

  it('rejects every non-string value instead of coercing it', () => {
    const validator = regexTimeout(/.*/);
    for (const value of [42, ['a'], { toString: () => 'a' }, null, undefined, true, Buffer.from('a')]) {
      const err = rejectionOf(() => validator(value));
      assert.equal(err.code, codes.VALUE_NOT_STRING, `value: ${String(value)}`);
    }
  });

  it('enforces maxLength before running the regular expression', () => {
    let hookCalls = 0;
    const validator = regexTimeout(EVIL_PATTERN, {
      maxLength: 20,
      onTimeout: () => {
        hookCalls += 1;
      },
    });
    const err = rejectionOf(() => validator(evilInput(40)));
    assert.equal(err.code, codes.VALUE_TOO_LONG);
    assert.equal(err.message, 'Value must be at most 20 characters long');
    assert.equal(hookCalls, 0, 'the regex must not run for oversized values');
  });

  it('accepts values exactly maxLength long and counts UTF-16 code units', () => {
    const validator = regexTimeout(/.+/u, { maxLength: 2 });
    assert.equal(validator('ab'), true);
    assert.equal(validator('😀'), true); // one emoji = 2 UTF-16 code units
    assert.equal(rejectionOf(() => validator('a😀')).code, codes.VALUE_TOO_LONG);
  });

  it('stops a catastrophic regex after timeoutMs (ReDoS)', async () => {
    const validator = regexTimeout(EVIL_PATTERN, { timeoutMs: 50 });
    const { ms, error } = await elapsed(() => validator(evilInput()));
    assert.ok(error instanceof RegexValidationError);
    assert.equal(error.code, codes.VALUE_TIMEOUT);
    assert.ok(error.cause instanceof RegexTimeoutError);
    assert.equal(error.cause.timeoutMs, 50);
    assert.equal(error.cause.inputLength, 41);
    assert.ok(ms >= 45, `took ${ms} ms`);
    assert.ok(ms < 1000, `took ${ms} ms`);
  });

  it('keeps working after a timeout', () => {
    const validator = regexTimeout(EVIL_PATTERN, { timeoutMs: 20 });
    assert.equal(rejectionOf(() => validator(evilInput())).code, codes.VALUE_TIMEOUT);
    assert.equal(validator('aaaa'), true);
    assert.equal(rejectionOf(() => validator('b')).code, codes.VALUE_NO_MATCH);
  });

  it('never echoes the input or the pattern in error messages', () => {
    const secretPattern = /(a+)+secret-pattern/;
    const validator = regexTimeout(secretPattern, { timeoutMs: 20 });
    for (const input of [evilInput(), 'nope']) {
      const err = rejectionOf(() => validator(input));
      assert.ok(!err.message.includes(input), err.message);
      assert.ok(!err.message.includes('secret-pattern'), err.message);
    }
  });

  it('uses custom messages', () => {
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 20,
      maxLength: 45,
      messages: {
        notString: 'Debe ser texto',
        tooLong: 'Demasiado largo',
        noMatch: 'Formato inválido',
        timeout: 'Tiempo agotado',
      },
    });
    assert.equal(rejectionOf(() => validator(1)).message, 'Debe ser texto');
    assert.equal(rejectionOf(() => validator('a'.repeat(46))).message, 'Demasiado largo');
    assert.equal(rejectionOf(() => validator('b')).message, 'Formato inválido');
    assert.equal(rejectionOf(() => validator(evilInput())).message, 'Tiempo agotado');
  });

  it('supports string patterns with flags, including Unicode property escapes', () => {
    assert.equal(regexTimeout('[a-z]+', { flags: 'i' })('HeLLo'), true);
    const letters = regexTimeout('\\p{L}+', { flags: 'u' });
    assert.equal(letters('Ñandú'), true);
    assert.equal(rejectionOf(() => letters('Ñandú1')).code, codes.VALUE_NO_MATCH);
  });
});

describe('regexTimeout() — onTimeout hook', () => {
  let warnings = [];
  const onWarning = (warning) => warnings.push(warning);

  beforeEach(() => {
    warnings = [];
    process.on('warning', onWarning);
  });

  afterEach(() => {
    process.off('warning', onWarning);
  });

  it('receives diagnostics but never the input value', () => {
    const calls = [];
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 20,
      onTimeout: (info, meta) => calls.push({ info, meta }),
    });
    const meta = { req: {}, location: 'body', path: 'code' };
    rejectionOf(() => validator(evilInput(), meta));
    assert.equal(calls.length, 1);
    const { info } = calls[0];
    assert.equal(calls[0].meta, meta);
    assert.equal(info.code, codes.VALUE_TIMEOUT);
    assert.equal(info.mode, 'sync');
    assert.equal(info.pattern, '^(?:(a+)+)$');
    assert.equal(info.flags, '');
    assert.equal(info.timeoutMs, 20);
    assert.equal(info.inputLength, 41);
    assert.equal(info.path, 'code');
    assert.equal(info.location, 'body');
    assert.ok(info.cause instanceof RegexTimeoutError);
    assert.ok(Object.isFrozen(info));
    const serialized = JSON.stringify({ ...info, cause: undefined });
    assert.ok(!serialized.includes('aaaaaaaaaa'), 'the input must not be in the hook info');
  });

  it('cannot break validation by throwing, and warns only once', async () => {
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 10,
      onTimeout: () => {
        throw new Error('logger down');
      },
    });
    assert.equal(rejectionOf(() => validator(evilInput())).code, codes.VALUE_TIMEOUT);
    assert.equal(rejectionOf(() => validator(evilInput())).code, codes.VALUE_TIMEOUT);
    await nextTurn();
    const ours = warnings.filter((w) => w.code === 'REGEX_TIMEOUT_HOOK_ERROR');
    assert.equal(ours.length, 1);
    assert.match(ours[0].message, /logger down/);
  });

  it('handles async hooks that reject (no unhandled rejection)', async () => {
    const validator = regexTimeout(EVIL_PATTERN, {
      timeoutMs: 10,
      onTimeout: async () => {
        throw new Error('async logger down');
      },
    });
    assert.equal(rejectionOf(() => validator(evilInput())).code, codes.VALUE_TIMEOUT);
    await delay(20);
    assert.ok(warnings.some((w) => /async logger down/.test(w.message)));
  });
});

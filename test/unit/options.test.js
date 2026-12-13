// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {
  regexTimeout,
  regexTimeoutAsync,
  testWithTimeout,
  createRegexWorkerPool,
  defaults,
} = require('../../lib/index.js');
const { compilePattern } = require('../../lib/options.js');

describe('pattern compilation', () => {
  it('accepts a RegExp and keeps its flags', () => {
    const { source, flags } = compilePattern(/abc/iu, undefined, true);
    assert.equal(source, '^(?:abc)$');
    assert.equal(flags, 'iu');
  });

  it('accepts a string pattern with the flags option', () => {
    const { regex, flags } = compilePattern('[a-z]+', 'i', true);
    assert.equal(flags, 'i');
    assert.ok(regex.test('ABC'));
  });

  it('accepts a RegExp created in another realm', () => {
    const foreign = vm.runInNewContext('/^x$/');
    assert.equal(compilePattern(foreign, undefined, true).source, '^(?:^x$)$');
  });

  it('always creates its own RegExp object', () => {
    const original = /abc/;
    original.exec = () => ({ index: 0 }); // a tampered instance
    const { regex } = compilePattern(original, undefined, false);
    assert.notEqual(regex, original);
    assert.equal(regex.exec, RegExp.prototype.exec);
  });

  it('rejects the "flags" option together with a RegExp', () => {
    assert.throws(() => regexTimeout(/a/, { flags: 'i' }), {
      name: 'TypeError',
      message: /only be used when the pattern is a string/,
    });
  });

  it('rejects patterns that are not a RegExp or a string', () => {
    for (const pattern of [undefined, null, 42, {}, ['a'], () => {}]) {
      assert.throws(() => regexTimeout(pattern), { name: 'TypeError' });
    }
  });

  it('rejects non-string flags', () => {
    assert.throws(() => regexTimeout('a', { flags: 1 }), { name: 'TypeError' });
  });

  it('rejects the stateful g and y flags', () => {
    assert.throws(() => regexTimeout(/a/g), { message: /"g" and "y" flags are not allowed/ });
    assert.throws(() => regexTimeout('a', { flags: 'y' }), { message: /"g" and "y"/ });
  });

  it('rejects the m flag in fullMatch mode but allows it otherwise', () => {
    assert.throws(() => regexTimeout(/a/m), { message: /"m" flag cannot be used with fullMatch/ });
    assert.doesNotThrow(() => regexTimeout(/^a$/m, { fullMatch: false }));
  });

  it('fails fast on invalid syntax when the validator is created', () => {
    assert.throws(() => regexTimeout('('), { name: 'SyntaxError' });
    assert.throws(() => regexTimeoutAsync('[a-'), { name: 'SyntaxError' });
    assert.throws(() => regexTimeout('a', { flags: 'q' }), { name: 'SyntaxError' });
  });

  it('does not let a pattern escape the full-match wrapper', () => {
    // As a raw string this would become ^(?:a)|(.*)$ and match anything.
    assert.throws(() => regexTimeout('a)|(.*'), { name: 'SyntaxError' });
  });
});

describe('fullMatch semantics', () => {
  it('requires the whole value to match by default', () => {
    assert.equal(testWithTimeout('a|b', 'a'), true);
    assert.equal(testWithTimeout('a|b', 'b'), true);
    assert.equal(testWithTimeout('a|b', 'ab'), false);
    assert.equal(testWithTimeout('a|b', 'xa'), false);
    assert.equal(testWithTimeout('a|b', 'bx'), false);
  });

  it('fixes the "^A|B$" precedence trap', () => {
    // Without grouping, /^[A-Z]+|[a-z]+$/ accepts "ABC123!" (it only needs to
    // start with capitals). With fullMatch the alternatives are grouped.
    assert.equal(/^[A-Z]+|[a-z]+$/.test('ABC123!'), true);
    assert.equal(testWithTimeout(/^[A-Z]+|[a-z]+$/, 'ABC123!'), false);
    assert.equal(testWithTimeout('[A-Z]+|[a-z]+', 'ABC'), true);
    assert.equal(testWithTimeout('[A-Z]+|[a-z]+', 'abc'), true);
    assert.equal(testWithTimeout('[A-Z]+|[a-z]+', 'ABCabc'), false);
  });

  it('cannot be bypassed with a newline', () => {
    assert.equal(testWithTimeout(/[a-z]+/, 'abc\n<script>'), false);
    assert.equal(testWithTimeout(/[a-z]+/, '<script>\nabc'), false);
  });

  it('searches anywhere in the value when fullMatch is false', () => {
    assert.equal(testWithTimeout('\\d+', 'id-42', { fullMatch: false }), true);
    assert.equal(testWithTimeout('\\d+', 'id-42'), false);
  });
});

describe('validator options', () => {
  it('rejects unknown options (catches typos at startup)', () => {
    assert.throws(() => regexTimeout(/a/, { timeout: 10 }), {
      name: 'TypeError',
      message: /Unknown option "timeout"/,
    });
    assert.throws(() => regexTimeout(/a/, { pool: createRegexWorkerPool() }), {
      message: /Unknown option "pool"/,
    });
  });

  it('rejects options that are not an object', () => {
    for (const options of [null, 'fast', 42, ['timeoutMs']]) {
      assert.throws(() => regexTimeout(/a/, options), { name: 'TypeError' });
    }
  });

  it('validates timeoutMs', () => {
    for (const timeoutMs of [0, -1, 1.5, '50', Number.NaN, Infinity]) {
      assert.throws(() => regexTimeout(/a/, { timeoutMs }), /timeoutMs/);
    }
    assert.throws(() => regexTimeout(/a/, { timeoutMs: 60_001 }), { name: 'RangeError' });
    assert.doesNotThrow(() => regexTimeout(/a/, { timeoutMs: 1 }));
    assert.doesNotThrow(() => regexTimeout(/a/, { timeoutMs: 60_000 }));
  });

  it('validates maxLength', () => {
    for (const maxLength of [-1, 1.5, Infinity, '10', null]) {
      assert.throws(() => regexTimeout(/a/, { maxLength }), /maxLength/);
    }
    assert.doesNotThrow(() => regexTimeout(/a/, { maxLength: 0 }));
  });

  it('validates fullMatch', () => {
    assert.throws(() => regexTimeout(/a/, { fullMatch: 'yes' }), /fullMatch/);
  });

  it('validates messages', () => {
    assert.throws(() => regexTimeout(/a/, { messages: { other: 'x' } }), /Unknown option "other"/);
    assert.throws(() => regexTimeout(/a/, { messages: { noMatch: '' } }), /non-empty string/);
    assert.throws(() => regexTimeout(/a/, { messages: { noMatch: 42 } }), /non-empty string/);
    assert.throws(() => regexTimeout(/a/, { messages: 'Invalid' }), { name: 'TypeError' });
  });

  it('validates hooks', () => {
    assert.throws(() => regexTimeout(/a/, { onTimeout: 'log' }), /onTimeout/);
    assert.throws(() => regexTimeoutAsync(/a/, { onUnavailable: {} }), /onUnavailable/);
  });

  it('validates the pool option of the async validator', () => {
    assert.throws(() => regexTimeoutAsync(/a/, { pool: {} }), /must be a RegexWorkerPool/);
    assert.throws(() => regexTimeoutAsync(/a/, { pool: { test() {} } }), /must be a RegexWorkerPool/);
  });

  it('reads every option exactly once (no time-of-check/time-of-use)', () => {
    let reads = 0;
    const options = {
      get timeoutMs() {
        reads += 1;
        return reads === 1 ? 10 : 'not a number';
      },
    };
    const validator = regexTimeout(/a/, options);
    assert.equal(validator('a'), true);
    assert.equal(reads, 1);
  });
});

describe('pool options', () => {
  it('validates size, maxQueue and maxWaitMs', () => {
    assert.throws(() => createRegexWorkerPool({ size: 0 }), { name: 'RangeError' });
    assert.throws(() => createRegexWorkerPool({ size: 65 }), { name: 'RangeError' });
    assert.throws(() => createRegexWorkerPool({ size: 1.5 }), { name: 'TypeError' });
    assert.throws(() => createRegexWorkerPool({ maxQueue: -1 }), { name: 'RangeError' });
    assert.throws(() => createRegexWorkerPool({ maxWaitMs: 0 }), { name: 'RangeError' });
    assert.throws(() => createRegexWorkerPool({ workers: 2 }), /Unknown option "workers"/);
  });

  it('validates resourceLimits and refuses dangerously small values', () => {
    assert.throws(
      () => createRegexWorkerPool({ resourceLimits: { stackSizeMb: 0.1 } }),
      { name: 'RangeError' },
    );
    assert.throws(
      () => createRegexWorkerPool({ resourceLimits: { maxOldGenerationSizeMb: 'big' } }),
      { name: 'TypeError' },
    );
    assert.throws(
      () => createRegexWorkerPool({ resourceLimits: { heapMb: 10 } }),
      /Unknown option "heapMb"/,
    );
    assert.doesNotThrow(() => createRegexWorkerPool({ resourceLimits: { stackSizeMb: 2 } }));
  });
});

describe('defaults', () => {
  it('are secure and immutable', () => {
    assert.equal(defaults.timeoutMs, 50);
    assert.equal(defaults.maxLength, 1000);
    assert.equal(defaults.fullMatch, true);
    assert.ok(Object.isFrozen(defaults));
    assert.ok(Object.isFrozen(defaults.pool));
    assert.ok(Object.isFrozen(defaults.pool.resourceLimits));
  });
});

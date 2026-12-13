// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Checks the public CommonJS entry point exactly as consumers load it
// (through the package name and the "exports" map).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const EXPECTED_EXPORTS = [
  'RegexPoolError',
  'RegexTimeoutError',
  'RegexValidationError',
  'RegexWorkerPool',
  'closeDefaultPool',
  'codes',
  'createRegexWorkerPool',
  'defaults',
  'getDefaultPool',
  'regexTimeout',
  'regexTimeoutAsync',
  'testWithTimeout',
  'testWithTimeoutAsync',
];

describe('CommonJS entry point', () => {
  it('exposes exactly the documented API', () => {
    const api = require('express-validator-regex-timeout-sm');
    assert.deepEqual(Object.keys(api).sort(), EXPECTED_EXPORTS);
  });

  it('exposes package.json', () => {
    const pkg = require('express-validator-regex-timeout-sm/package.json');
    assert.equal(pkg.name, 'express-validator-regex-timeout-sm');
  });

  it('does not expose internal files (encapsulation through "exports")', () => {
    for (const internal of ['lib/pool.js', 'lib/worker.js', 'lib/index.js', 'esm/index.mjs']) {
      assert.throws(() => require(`express-validator-regex-timeout-sm/${internal}`), {
        code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
      });
    }
  });
});

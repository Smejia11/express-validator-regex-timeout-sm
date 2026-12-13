// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

// Checks the public ESM entry point exactly as consumers load it, and that
// `import` and `require` share the same implementation (no dual package hazard).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as esm from 'express-validator-regex-timeout-sm';
import {
  regexTimeout,
  regexTimeoutAsync,
  createRegexWorkerPool,
  RegexValidationError,
  codes,
} from 'express-validator-regex-timeout-sm';

const require = createRequire(import.meta.url);
const cjs = require('express-validator-regex-timeout-sm');

describe('ESM entry point', () => {
  it('exposes the same named exports as the CommonJS entry point', () => {
    assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
  });

  it('has no default export (named exports only)', () => {
    assert.equal('default' in esm, false);
  });

  it('shares the same objects with CommonJS (instanceof works across both)', () => {
    for (const name of Object.keys(cjs)) {
      assert.equal(esm[name], cjs[name], name);
    }
    const err = (() => {
      try {
        regexTimeout(/a/)('b');
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    assert.ok(err instanceof cjs.RegexValidationError);
    assert.ok(err instanceof RegexValidationError);
  });

  it('works end to end', async () => {
    const pool = createRegexWorkerPool();
    const validator = regexTimeoutAsync(/[0-9]{4}/, { pool });
    assert.equal(await validator('2026'), true);
    await assert.rejects(validator('20x6'), { code: codes.VALUE_NO_MATCH });
    await pool.close();
  });
});

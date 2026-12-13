// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const vm = require('node:vm');
const { RegexTimeoutError } = require('./errors');

// One context and one precompiled script, created lazily on first use (no
// work at import time). The context has a null prototype and code generation
// from strings disabled: the script can only see the two values placed in it.
//
// Note: node:vm is NOT a security sandbox and is not used as one here. It is
// only used for its `timeout` option, which interrupts a runaway regular
// expression. The code that runs is a constant string written by this
// package; untrusted input is only ever passed as data.
let context = null;
let script = null;

function ensureRunner() {
  if (script === null) {
    context = vm.createContext(Object.create(null), {
      name: 'express-validator-regex-timeout-sm',
      codeGeneration: { strings: false, wasm: false },
    });
    script = new vm.Script('re.test(input)', {
      filename: 'express-validator-regex-timeout-sm/vm-runner.js',
    });
  }
}

/**
 * Runs `regex.test(input)` synchronously, aborting after `timeoutMs`.
 * Blocks the event loop for at most (about) `timeoutMs`.
 *
 * @param {RegExp} regex a RegExp created by this package (no g/y flags)
 * @param {string} input
 * @param {number} timeoutMs
 * @returns {boolean}
 */
function runWithTimeout(regex, input, timeoutMs) {
  ensureRunner();
  context.re = regex;
  context.input = input;
  try {
    return script.runInContext(context, {
      timeout: timeoutMs,
      breakOnSigint: false,
      displayErrors: false,
    });
  } catch (err) {
    if (err !== null && typeof err === 'object' && err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new RegexTimeoutError(timeoutMs, input.length, { cause: err });
    }
    throw err;
  } finally {
    // Do not keep (possibly large) untrusted strings alive between calls.
    context.re = null;
    context.input = null;
  }
}

module.exports = { runWithTimeout };

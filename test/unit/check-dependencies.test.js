// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { checkDependencies, main } = require('../../scripts/check-dependencies.js');

const allowlist = {
  packages: {
    eslint: { repository: 'https://github.com/eslint/eslint', reason: 'Linter.' },
  },
};
const lockEntry = {
  resolved: 'https://registry.npmjs.org/eslint/-/eslint-10.1.0.tgz',
  integrity: 'sha512-AAAA',
};
const lock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/eslint': lockEntry } };
const pkg = { devDependencies: { eslint: '^10.1.0' } };

function errorsFor(overrides) {
  return checkDependencies({ pkg, lock, allowlist, ...overrides });
}

test('check-dependencies: the repository itself passes', () => {
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(main(path.join(__dirname, '..', '..')), 0);
  } finally {
    console.log = log;
  }
});

test('check-dependencies: an approved package from the registry passes', () => {
  assert.deepEqual(errorsFor({}), []);
});

test('check-dependencies: rejects a package missing from the allowlist', () => {
  const errors = errorsFor({ pkg: { devDependencies: { eslint: '^10.1.0', 'eslint-hallucinated': '^1.0.0' } } });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"eslint-hallucinated" \(devDependencies\) is not in/);
});

test('check-dependencies: rejects an unapproved peer dependency', () => {
  const errors = errorsFor({ pkg: { ...pkg, peerDependencies: { lookalike: '>=1' } } });
  assert.match(errors.join('\n'), /"lookalike" \(peerDependencies\) is not in/);
});

test('check-dependencies: rejects runtime dependencies, even approved ones', () => {
  for (const field of ['dependencies', 'optionalDependencies']) {
    const errors = errorsFor({ pkg: { ...pkg, [field]: { eslint: '^10.1.0' } } });
    assert.match(errors.join('\n'), new RegExp(`"${field}" must stay empty`));
  }
  const bundled = errorsFor({ pkg: { ...pkg, bundleDependencies: ['eslint'] } });
  assert.match(bundled.join('\n'), /"bundleDependencies" must stay empty/);
});

test('check-dependencies: rejects aliases, git, URLs and local paths behind an approved name', () => {
  for (const spec of [
    'npm:other-package@^1.0.0',
    'github:someone/eslint',
    'someone/eslint',
    'git+https://example.com/eslint.git',
    'https://example.com/eslint.tgz',
    'file:../eslint',
  ]) {
    const errors = errorsFor({ pkg: { devDependencies: { eslint: spec } } });
    assert.match(errors.join('\n'), /must be a version range from the npm registry/, spec);
  }
});

test('check-dependencies: accepts ordinary version ranges', () => {
  for (const spec of ['10.1.0', '^10.1.0', '~10.1.0', '>=10.0.0 <11', '^9 || ^10', '*', 'latest']) {
    assert.deepEqual(errorsFor({ pkg: { devDependencies: { eslint: spec } } }), [], spec);
  }
});

test('check-dependencies: allowlist entries need a repository and a reason, and must be used', () => {
  const errors = errorsFor({
    allowlist: { packages: { eslint: { repository: 'github.com/eslint/eslint', reason: ' ' }, unused: allowlist.packages.eslint } },
  });
  const text = errors.join('\n');
  assert.match(text, /"eslint" needs a "repository"/);
  assert.match(text, /"eslint" needs a "reason"/);
  assert.match(text, /"unused" is not used in package.json/);
});

test('check-dependencies: lockfile packages must come from the npm registry with sha512', () => {
  const cases = [
    [{ ...lockEntry, resolved: 'https://registry.example.com/eslint.tgz' }, /is not resolved from/],
    [{ ...lockEntry, resolved: undefined }, /is not resolved from/],
    [{ ...lockEntry, integrity: 'sha1-AAAA' }, /no sha512 integrity hash/],
    [{ link: true, resolved: '../eslint' }, /is a link/],
  ];
  for (const [entry, expected] of cases) {
    const errors = errorsFor({ lock: { lockfileVersion: 3, packages: { '': {}, 'node_modules/eslint': entry } } });
    assert.match(errors.join('\n'), expected);
  }
});

test('check-dependencies: requires lockfileVersion 2 or newer', () => {
  const errors = errorsFor({ lock: { lockfileVersion: 1, dependencies: {} } });
  assert.match(errors.join('\n'), /lockfileVersion 2 or newer/);
});

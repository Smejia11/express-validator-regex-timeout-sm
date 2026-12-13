// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Supply-chain checks on the package that would be published to npm:
// only the intended files, no install scripts, no runtime dependencies.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const pkg = require('../../package.json');

const ROOT = path.join(__dirname, '..', '..');

const EXPECTED_FILES = [
  'CHANGELOG.md',
  'LICENSE',
  'README.es.md', // npm always includes README* files
  'README.md',
  'SECURITY.md',
  'esm/index.d.mts',
  'esm/index.mjs',
  'lib/errors.js',
  'lib/index.d.ts',
  'lib/index.js',
  'lib/options.js',
  'lib/pool.js',
  'lib/sync.js',
  'lib/validators.js',
  'lib/worker.js',
  'package.json',
];

/**
 * Finds the "files" list in the output of `npm pack --json`, whose shape has
 * changed between npm versions (an array of results, or an object).
 */
function findFiles(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFiles(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value.files)) return value.files;
    for (const item of Object.values(value)) {
      const found = findFiles(item);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

describe('published package', () => {
  it('has no runtime dependencies', () => {
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.optionalDependencies, undefined);
    assert.equal(pkg.bundledDependencies, undefined);
  });

  it('declares no install-time scripts', () => {
    for (const script of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack']) {
      assert.equal(pkg.scripts[script], undefined, script);
    }
  });

  it('only contains the allowlisted files', (t) => {
    const npmCli = process.env.npm_execpath;
    if (npmCli === undefined || !/npm-cli\.js$/.test(npmCli)) {
      t.skip('run through "npm test" to check the packed files');
      return;
    }
    const output = execFileSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const files = findFiles(JSON.parse(output));
    assert.ok(files, `unexpected "npm pack --json" output: ${output.slice(0, 200)}`);
    const packed = files
      .map((file) => (typeof file === 'string' ? file : file.path).split(path.sep).join('/'))
      .sort();
    assert.deepEqual(packed, EXPECTED_FILES);
  });

  it('points "exports" only at files that are published', () => {
    const targets = [
      pkg.main,
      pkg.types,
      pkg.exports['.'].import.types,
      pkg.exports['.'].import.default,
      pkg.exports['.'].require.types,
      pkg.exports['.'].require.default,
    ].map((target) => target.replace(/^\.\//, ''));
    for (const target of targets) {
      assert.ok(EXPECTED_FILES.includes(target), target);
    }
  });

  it('carries the SPDX license and copyright header in every published code file', () => {
    const header =
      '// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo\n// SPDX-License-Identifier: MIT\n';
    const codeFiles = EXPECTED_FILES.filter((file) => /^(lib|esm)\//.test(file));
    assert.ok(codeFiles.length > 0);
    for (const file of codeFiles) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      assert.ok(text.startsWith(header), `${file} must start with the SPDX header`);
    }
  });
});

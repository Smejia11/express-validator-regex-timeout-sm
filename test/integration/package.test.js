'use strict';

// Supply-chain checks on the package that would be published to npm:
// only the intended files, no install scripts, no runtime dependencies.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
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
    const [{ files }] = JSON.parse(output);
    const packed = files.map((file) => file.path.split(path.sep).join('/')).sort();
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
});

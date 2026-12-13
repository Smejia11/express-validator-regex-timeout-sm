// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Checks that every package in package.json was approved by the maintainer and that
// package-lock.json only installs packages from the npm registry with a sha512 hash.
//
// A package name invented by an AI tool, or a look-alike of a real one (slopsquatting,
// typosquatting), cannot reach `main` without a visible change to
// .github/allowed-dependencies.json in the same pull request.
//
// No dependencies and no network, so CI runs it before `npm ci` installs anything.

const fs = require('node:fs');
const path = require('node:path');

const REGISTRY = 'https://registry.npmjs.org/';
const ALLOWLIST_FILE = '.github/allowed-dependencies.json';
const RUNTIME_FIELDS = [
  'dependencies',
  'optionalDependencies',
  'bundleDependencies',
  'bundledDependencies',
];
const DECLARED_FIELDS = ['devDependencies', 'peerDependencies'];
// A version or range from the registry. Rejects aliases (npm:other), git, GitHub
// shorthands (user/repo), URLs and local paths (file:, link:).
const REGISTRY_SPEC = /^[\w.^~<>=|*\s-]+$/;

function isEmpty(value) {
  if (value === undefined || value === null || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function checkDependencies({ pkg, lock, allowlist }) {
  const errors = [];
  const allowed = (allowlist && allowlist.packages) || {};

  for (const field of RUNTIME_FIELDS) {
    if (!isEmpty(pkg[field])) {
      errors.push(`package.json: "${field}" must stay empty (no runtime dependencies).`);
    }
  }

  const declared = new Set();
  for (const field of DECLARED_FIELDS) {
    for (const [name, spec] of Object.entries(pkg[field] || {})) {
      declared.add(name);
      if (!Object.hasOwn(allowed, name)) {
        errors.push(
          `package.json: "${name}" (${field}) is not in ${ALLOWLIST_FILE}. Check on npmjs.com ` +
            'that the name exists and that its maintainers and repository are the expected ones, ' +
            'then add it with its repository and the reason.',
        );
      }
      if (typeof spec !== 'string' || !REGISTRY_SPEC.test(spec)) {
        errors.push(
          `package.json: "${name}" (${field}) must be a version range from the npm registry, ` +
            `not ${JSON.stringify(spec)}.`,
        );
      }
    }
  }

  for (const [name, entry] of Object.entries(allowed)) {
    if (!declared.has(name)) {
      errors.push(`${ALLOWLIST_FILE}: "${name}" is not used in package.json; remove it.`);
    }
    if (!entry || typeof entry.repository !== 'string' || !entry.repository.startsWith('https://')) {
      errors.push(`${ALLOWLIST_FILE}: "${name}" needs a "repository" (https URL).`);
    }
    if (!entry || typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      errors.push(`${ALLOWLIST_FILE}: "${name}" needs a "reason".`);
    }
  }

  if (lock) {
    if (!(lock.lockfileVersion >= 2) || !lock.packages) {
      errors.push('package-lock.json: lockfileVersion 2 or newer is required.');
    } else {
      for (const [location, entry] of Object.entries(lock.packages)) {
        if (location === '') continue;
        if (entry.link) {
          errors.push(`package-lock.json: "${location}" is a link; only registry packages are allowed.`);
          continue;
        }
        if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith(REGISTRY)) {
          errors.push(`package-lock.json: "${location}" is not resolved from ${REGISTRY}.`);
        }
        if (typeof entry.integrity !== 'string' || !entry.integrity.startsWith('sha512-')) {
          errors.push(`package-lock.json: "${location}" has no sha512 integrity hash.`);
        }
      }
    }
  }

  return errors;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main(root) {
  const lockFile = path.join(root, 'package-lock.json');
  const lock = fs.existsSync(lockFile) ? readJson(lockFile) : null;
  const errors = checkDependencies({
    pkg: readJson(path.join(root, 'package.json')),
    lock,
    allowlist: readJson(path.join(root, ALLOWLIST_FILE)),
  });
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    return 1;
  }
  const count = Object.keys(lock ? lock.packages : {}).length - (lock ? 1 : 0);
  console.log(
    `Dependencies approved in ${ALLOWLIST_FILE}; ` +
      (lock
        ? `${count} packages in package-lock.json come from ${REGISTRY} with sha512 hashes.`
        : 'no package-lock.json to check.'),
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = main(path.join(__dirname, '..'));
}

module.exports = { checkDependencies, main };

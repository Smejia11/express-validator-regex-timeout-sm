// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Self-contained ESLint flat config (no shareable configs or plugins, so the
// only development dependency needed for linting is eslint itself).

const nodeGlobals = Object.fromEntries(
  [
    'AbortController',
    'AbortSignal',
    'Buffer',
    'TextDecoder',
    'TextEncoder',
    'URL',
    'clearImmediate',
    'clearInterval',
    'clearTimeout',
    'console',
    'fetch',
    'performance',
    'process',
    'queueMicrotask',
    'setImmediate',
    'setInterval',
    'setTimeout',
    'structuredClone',
  ].map((name) => [name, 'readonly']),
);

const rules = {
  // Possible problems
  'no-async-promise-executor': 'error',
  'no-constant-condition': 'error',
  'no-control-regex': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-empty-character-class': 'error',
  'no-fallthrough': 'error',
  'no-invalid-regexp': 'error',
  'no-misleading-character-class': 'error',
  'no-promise-executor-return': 'error',
  'no-redeclare': 'error',
  'no-self-compare': 'error',
  'no-undef': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unused-private-class-members': 'error',
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'all' }],
  'no-useless-backreference': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  // Security-relevant
  'no-caller': 'error',
  'no-eval': 'error',
  'no-extend-native': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-proto': 'error',
  'no-script-url': 'error',
  'no-throw-literal': 'error',
  'no-prototype-builtins': 'error',
  // Style that prevents bugs
  eqeqeq: ['error', 'always'],
  'no-var': 'error',
  'prefer-const': 'error',
  'no-empty': 'error',
  'no-useless-catch': 'error',
  'no-sequences': 'error',
  'no-new-wrappers': 'error',
  'no-shadow-restricted-names': 'error',
};

module.exports = [
  {
    ignores: ['node_modules/', 'coverage/'],
  },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, __dirname: 'readonly', __filename: 'readonly' },
    },
    rules: { ...rules, strict: ['error', 'global'] },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules,
  },
  {
    // A library must not write to the console: report through errors/hooks.
    files: ['lib/**/*.js'],
    rules: { 'no-console': 'error' },
  },
];
